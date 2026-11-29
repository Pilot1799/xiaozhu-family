import { createHmac } from 'node:crypto';
import { Invalid } from './store.mjs';
import { usernameValue } from './accounts.mjs';

const passwordValue = value => {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128 || /[\0\r\n]/.test(value)) throw new Invalid('密码须为 8–128 个字符');
  return value;
};

// 家庭版账号管理：本地用户名 + 密码；与音乐原生服务（music-native）同名同密码关联，
// 一个账号通吃音乐/影视/阅读三条线。不再有邮箱、验证码、注册开放。
export async function createMemberAccounts(store, accounts, sso, env, fetcher = fetch) {
  const ready = Boolean(sso.enabled && env.LEGACY_MUSIC_ADMIN_PASSWORD);
  const fingerprint = value => createHmac('sha256', env.HAPPY_SECRET || 'local-family').update(JSON.stringify(value)).digest('hex');
  const origin = env.LEGACY_MUSIC_ORIGIN || 'http://127.0.0.1:19527';

  async function native(method, path, body) {
    if (!ready) throw new Invalid('音乐账号服务尚未配置', 503);
    let response;
    try {
      response = await fetcher(origin + path, {
        method,
        redirect: 'error',
        headers: {
          'X-Frontend-Auth': env.LEGACY_MUSIC_ADMIN_PASSWORD,
          'Content-Type': 'application/json'
        },
        ...(body ? {
          body: JSON.stringify(body)
        } : {}),
        signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw new Invalid('音乐账号服务暂未响应，请稍后重试', 503);
    }
    if (!response.ok) throw new Invalid(response.status === 409 ? '用户名已存在' : '音乐账号服务暂时无法处理', response.status === 409 ? 409 : 503);
    return response.json();
  }

  async function linkIdentity(userId, username, password) {
    // 保证音乐原生服务里有同名账号，再走 SSO 登录建立外部身份与凭据。
    const users = await native('GET', '/api/users');
    if (!Array.isArray(users)) throw new Invalid('音乐账号列表暂不可用', 503);
    const existing = users.find(u => String(u.name).toLowerCase() === username.toLowerCase());
    if (existing && existing.disabled) throw new Invalid('音乐账号已被禁用', 409);
    if (!existing) {
      const created = await native('POST', '/api/users', {
        name: username,
        password
      });
      if (!created.success) throw new Invalid('音乐账号创建未完成，请重试', 503);
    }
    const token = await sso.login(username, password);
    try {
      const session = await accounts.session(token);
      if (!session || session.id !== userId) throw new Invalid('账号关联未通过', 409);
    } finally {
      await accounts.logout(token);
    }
    return true;
  }

  return {
    ready,
    usernameValue,
    passwordValue,
    async profile(id) {
      const identity = await store.get("SELECT subject AS lxUsername FROM external_identities WHERE provider='lx' AND user_id=?", id);
      const row = await store.get('SELECT username,is_admin,disabled FROM users WHERE id=?', id);
      return {
        username: row?.username || null,
        linked: Boolean(identity),
        lxUsername: identity?.lxUsername || null,
        isAdmin: Boolean(row?.is_admin),
        disabled: Boolean(row?.disabled)
      };
    },
    async ensureMusic(userId, username, password) {
      if (!ready) return false;
      if (await sso.hasMusicGrant(userId)) return true;
      try {
        return await linkIdentity(userId, username, password);
      } catch (error) {
        await store.audit('music_link_failed', userId + ':' + error.message);
        return false;
      }
    },
    async create(data) {
      const username = usernameValue(data.username);
      const password = passwordValue(data.password);
      const isAdmin = data.isAdmin === true;
      const existing = await store.get('SELECT id FROM users WHERE username=?', username);
      if (existing) throw new Invalid('用户名已存在', 409);
      const userId = isAdmin ? await accounts.createOwner(username, password) : await accounts.seed(username, password);
      const linked = await this.ensureMusic(userId, username, password);
      return {
        id: userId,
        username,
        linked
      };
    },
    async setDisabled(id, disabled) {
      const row = await store.run('UPDATE users SET disabled=? WHERE id=? AND is_admin=0', disabled ? 1 : 0, id);
      if (!row.changes) throw new Invalid('账号不存在或不能停用管理员', 404);
      await store.run('DELETE FROM sessions WHERE user_id=?', id);
      await store.audit(disabled ? 'account_disabled' : 'account_enabled', id);
      return {
        id
      };
    },
    async remove(id) {
      const row = await store.get('SELECT username,is_admin FROM users WHERE id=?', id);
      if (!row || row.is_admin) throw new Invalid('账号不存在或不能删除管理员', 404);
      await store.tx(async () => {
        await store.run('DELETE FROM sessions WHERE user_id=?', id);
        await store.run('DELETE FROM sso_codes WHERE user_id=?', id);
        await store.run('DELETE FROM external_credentials WHERE user_id=?', id);
        await store.run('DELETE FROM external_identities WHERE user_id=?', id);
        await store.run('DELETE FROM account_subjects WHERE user_id=?', id);
        await store.run('DELETE FROM users WHERE id=?', id);
      });
      await store.audit('account_removed', `${id}:${row.username}`);
      return {
        id
      };
    },
    async resetPassword(id, password) {
      password = passwordValue(password);
      const row = await store.get('SELECT username FROM users WHERE id=?', id);
      if (!row) throw new Invalid('账号不存在', 404);
      await store.tx(async () => {
        await accounts.setPassword(id, password);
        await store.run('DELETE FROM external_credentials WHERE user_id=?', id);
      });
      // 若该账号有音乐身份，同步改原生密码，保证下次登录仍可关联。
      const identity = await store.get("SELECT subject FROM external_identities WHERE provider='lx' AND user_id=?", id);
      if (identity && ready) {
        try {
          await native('PUT', '/api/users', {
            name: identity.subject,
            password
          });
        } catch (error) {
          await store.audit('music_password_sync_failed', `${id}:${error.message}`);
        }
      }
      await store.audit('admin_password_reset', id);
      return {
        id
      };
    },
    async list() {
      return (await store.all(`SELECT u.id,u.username,u.is_admin,u.disabled,u.created_at,
        e.subject AS lxUsername FROM users u
        LEFT JOIN external_identities e ON e.user_id=u.id AND e.provider='lx'
        ORDER BY u.is_admin DESC, u.id ASC`)).map(row => ({
        id: row.id,
        username: row.username,
        isAdmin: Boolean(row.is_admin),
        disabled: Boolean(row.disabled),
        linked: Boolean(row.lxUsername),
        lxUsername: row.lxUsername || null,
        createdAt: row.created_at
      }));
    },
    async summary() {
      const total = (await store.get('SELECT count(*) n FROM users')).n;
      const disabled = (await store.get('SELECT count(*) n FROM users WHERE disabled=1')).n;
      const admins = (await store.get('SELECT count(*) n FROM users WHERE is_admin=1')).n;
      return {
        total,
        admins,
        disabled,
        limits: {
          playlists: 30,
          songsPerPlaylist: 1000,
          tvHistory: 10
        }
      };
    }
  };
}
