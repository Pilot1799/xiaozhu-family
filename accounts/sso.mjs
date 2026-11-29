import { randomBytes, randomUUID, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { Invalid } from './store.mjs';
import { digest, equal } from './accounts.mjs';

const services = ['ting', 'kan', 'yue'];

export async function createSso(store, accounts, env, fetcher = fetch) {
  const legacyOrigin = env.LEGACY_MUSIC_ORIGIN || 'http://127.0.0.1:19527';
  const enabled = env.PIG_SSO_ENABLED === '1';
  const encryptionKey = createHash('sha256').update(env.HAPPY_SECRET || 'local-tests-only').digest();

  await store.db.exec(`CREATE TABLE IF NOT EXISTS account_subjects(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,subject TEXT NOT NULL UNIQUE) STRICT;
 CREATE TABLE IF NOT EXISTS external_identities(provider TEXT NOT NULL,subject TEXT NOT NULL,user_id INTEGER NOT NULL REFERENCES users(id),display_name TEXT NOT NULL,PRIMARY KEY(provider,subject),UNIQUE(provider,user_id)) STRICT;
 CREATE TABLE IF NOT EXISTS external_credentials(user_id INTEGER PRIMARY KEY REFERENCES users(id),sealed TEXT NOT NULL,verified_at INTEGER NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS sso_codes(digest TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),service TEXT NOT NULL,state TEXT NOT NULL,challenge TEXT NOT NULL,expires_at INTEGER NOT NULL,parent_token TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE) STRICT;
 CREATE INDEX IF NOT EXISTS sso_codes_expiry ON sso_codes(expires_at);`);
  function seal(value) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
  }
  function unseal(value) {
    const b = Buffer.from(value, 'base64url'),
      dec = createDecipheriv('aes-256-gcm', encryptionKey, b.subarray(0, 12));
    dec.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([dec.update(b.subarray(28)), dec.final()]));
  }
  async function jsonRequest(path, init) {
    let r;
    try {
      r = await fetcher(legacyOrigin + path, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw new Invalid('音乐服务暂时没有响应，请稍后重试', 503);
    }
    if (!r.ok) throw new Invalid('音乐账号验证暂未通过，请重试', [401, 403].includes(r.status) ? 401 : 503);
    const text = await r.text();
    if (text.length > 16000) throw new Invalid('账号验证响应异常', 502);
    const data = JSON.parse(text);
    return { data, cookie: r.headers.getSetCookie?.().map(c => c.split(';')[0]).join('; ') || '' };
  }
  async function credentials(user) {
    const row = await store.get('SELECT * FROM external_credentials WHERE user_id=?', user);
    if (!row) return null;
    try {
      return {
        ...unseal(row.sealed),
        verifiedAt: row.verified_at
      };
    } catch {
      return null;
    }
  }
  async function legacyActive(user) {
    const value = await credentials(user);
    if (!value) return null;
    if (value.verifiedAt + 60_000 > store.clock()) return value;
    try {
      const { data, cookie } = await jsonRequest('/api/music/auth/verify', {
        headers: {
          'x-user-token': value.token,
          'x-user-name': value.username,
          Accept: 'application/json'
        }
      });
      if (data.valid && data.user === value.username) {
        const refreshed = {
          ...value,
          cookie
        };
        await store.run('UPDATE external_credentials SET verified_at=?,sealed=? WHERE user_id=?', store.clock(), seal(refreshed), user);
        return refreshed;
      }
    } catch (error) {
      if (error.status !== 401) throw new Invalid('音乐服务暂时没有响应，请稍后重试', 503);
    }
    return null;
  }
  // 家庭版权益：账号存在且未被停用即全线可用。
  const rights = async user => await store.rights(user);
  function authorizeService(req) {
    const service = req.headers['x-pig-service'];
    if (!enabled || !services.includes(service)) throw new Invalid('服务未授权', 401);
    const key = env[service === 'ting' ? 'TING_ACCESS_TOKEN' : service === 'kan' ? 'KAN_ACCESS_TOKEN' : 'READ_ACCESS_TOKEN'];
    if (!key || key.length < 32 || !equal(req.headers.authorization || '', 'Bearer ' + key)) throw new Invalid('服务未授权', 401);
    return service;
  }
  async function profile(user, service) {
    const access = await store.rights(user.id);
    const identity = await store.get("SELECT subject,display_name FROM external_identities WHERE provider='lx' AND user_id=?", user.id);
    await store.run('INSERT OR IGNORE INTO account_subjects VALUES(?,?)', user.id, randomUUID());
    const subject = (await store.get('SELECT subject FROM account_subjects WHERE user_id=?', user.id)).subject;
    const result = {
      subject: 'happy:' + subject,
      displayName: identity?.display_name || user.username,
      username: user.username,
      isAdmin: Boolean(user.is_admin),
      disabled: Boolean(user.disabled),
      rights: access,
      active: service === 'yue' ? access.ting.active || access.kan.active : access[service].active
    };
    if (service === 'ting' && result.active) {
      const music = await legacyActive(user.id);
      if (!music) throw new Invalid('音乐账号尚未关联，请先重新登录', 409);
      result.musicAuth = {
        username: music.username,
        token: music.token
      };
    }
    return result;
  }
  return {
    enabled,
    rights,
    authorizeService,
    async musicCheckHeaders(id) {
      const value = await legacyActive(id);
      return value ? { 'x-user-name': value.username, 'x-user-token': value.token } : {};
    },
    async hasMusicGrant(id) { return (await credentials(id))?.token?.startsWith('family1.') === true; },
    async readerSession(req) {
      if (authorizeService(req) !== 'yue') throw new Invalid('服务未授权', 401);
      const user = await accounts.session(req.headers['x-pig-session']);
      if (!user || !services.includes(user.service) || user.management) throw new Invalid('请先登录小猪账号', 401);
      return await profile(user, 'yue');
    },
    async serviceLogout(req) {
      const service = authorizeService(req);
      const user = await accounts.session(req.headers['x-pig-session']);
      if (user?.service === service || service === 'yue' && user && !user.management && services.includes(user.service)) await accounts.logout(req.headers['x-pig-session']);
      return {
        ok: true
      };
    },
    async serviceLogin(req, data) {
      const service = authorizeService(req);
      // 家庭版：本地账号是唯一权威，服务登录直接验本地密码（停用账号在 accounts.login 里拒绝）。
      // LX 音乐凭据只在音乐线（ting）的 profile 里按需附带，不再作为登录前置条件。
      const parent = await accounts.login(data.username, data.password);
      const user = await accounts.session(parent);
      try {
        const result = await profile(user, service);
        if (!result.active) throw new Invalid('账号已停用，请联系管理员', 403);
        return {
          ...result,
          session: await accounts.issueSession(user.id, digest(parent), service),
          ...(service === 'yue' && ['ting', 'kan'].includes(data.companionService) ? {
            companionSession: await accounts.issueSession(user.id, digest(parent), data.companionService)
          } : {})
        };
      } catch (error) {
        await accounts.logout(parent);
        throw error;
      }
    },
    async musicFromTv(req) {
      if (authorizeService(req) !== 'ting') throw new Invalid('服务未授权', 401);
      const user = await accounts.session(req.headers['x-pig-session']);
      if (!user || user.service !== 'kan') throw new Invalid('请重新登录小猪TV', 401);
      return await profile(user, 'ting');
    },
    async musicClientRights(req, username) {
      if (authorizeService(req) !== 'ting' || typeof username !== 'string' || !username || username.length > 128) throw new Invalid('服务未授权', 401);
      const identity = await store.get("SELECT user_id FROM external_identities WHERE provider='lx' AND subject=?", username);
      if (!identity) return {
        active: false,
        needsLink: true
      };
      return {
        active: await store.accountActive(identity.user_id)
      };
    },
    async displayName(user) {
      return (await store.get("SELECT display_name FROM external_identities WHERE provider='lx' AND user_id=?", user))?.display_name;
    },
    async login(username, password) {
      if (!enabled) throw new Invalid('音乐账号接入尚未启用', 503);
      if (typeof username !== 'string' || !username.trim() || username.length > 128 || typeof password !== 'string' || !password || password.length > 128) throw new Invalid('请输入用户名和密码', 400);
      const { data, cookie } = await jsonRequest('/api/music/auth', {
        method: 'POST',
        headers: {
          ...(env.LEGACY_MUSIC_ADMIN_PASSWORD ? { 'X-Frontend-Auth': env.LEGACY_MUSIC_ADMIN_PASSWORD } : {}),
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          username: username.trim(),
          password,
          mode: 'user'
        })
      });
      if (!data.success || typeof data.token !== 'string' || data.token.length > 4096 || data.username !== username.trim()) throw new Invalid('用户名或密码不正确', 401);
      const user = await store.tx(async () => {
        const found = await store.get("SELECT user_id FROM external_identities WHERE provider='lx' AND subject=?", data.username);
        let id = found?.user_id || null;
        if (!id) {
          const localName = /^[A-Za-z0-9][A-Za-z0-9_.-]{2,39}$/.test(data.username) ? data.username : 'lx-' + digest(data.username).slice(0, 28);
          id = await accounts.seed(localName, randomBytes(32).toString('hex'));
        }
        if (!found) await store.run("INSERT INTO external_identities VALUES('lx',?,?,?)", data.username, id, data.username);
        await store.run('INSERT INTO external_credentials VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET sealed=excluded.sealed,verified_at=excluded.verified_at', id, seal({
          username: data.username,
          token: data.token,
          cookie
        }), store.clock());
        return id;
      });
      return await accounts.issueSession(user);
    },
    async issue(user, {
      service,
      state,
      challenge
    }, parentSession) {
      if (!enabled || !services.includes(service) || !/^([a-f0-9]{64})$/.test(state || '') || !/^([a-f0-9]{64})$/.test(challenge || '')) throw new Invalid('登录跳转请求无效', 400);
      const parent = await accounts.session(parentSession);
      if (!parent || parent.service || parent.id !== user.id) throw new Invalid('请重新登录', 401);
      const access = await store.rights(user.id);
      if (!(service === 'yue' ? access.ting.active || access.kan.active : access[service].active)) throw new Invalid('账号已停用，请联系管理员', 403);
      const code = randomBytes(32).toString('hex');
      await store.tx(async () => {
        await store.run('DELETE FROM sso_codes WHERE expires_at<=?', store.clock());
        await store.run('INSERT INTO sso_codes VALUES(?,?,?,?,?,?,?)', digest(code), user.id, service, state, challenge, store.clock() + 90_000, digest(parentSession));
      });
      return code;
    },
    async exchange(req, data) {
      const service = authorizeService(req);
      const code = await store.get('SELECT * FROM sso_codes WHERE digest=?', digest(String(data.code || '')));
      if (!code || code.service !== service || code.expires_at <= store.clock() || !equal(code.state, data.state) || !/^([a-f0-9]{64})$/.test(data.verifier || '') || !equal(code.challenge, digest(data.verifier))) throw new Invalid('登录链接失效，请重新进入', 401);
      const user = await store.get('SELECT id,username FROM users WHERE id=?', code.user_id);
      const result = await profile(user, service);
      if (!result.active) throw new Invalid('账号已停用，请联系管理员', 403);
      await store.tx(async () => {
        if (!(await store.run('DELETE FROM sso_codes WHERE digest=? AND expires_at>?', code.digest, store.clock())).changes) throw new Invalid('登录链接已使用，请重新进入', 401);
      });
      return {
        ...result,
        session: await accounts.issueSession(user.id, code.parent_token, service)
      };
    },
    async session(req) {
      const service = authorizeService(req);
      const user = await accounts.session(req.headers['x-pig-session']);
      if (!user || user.service !== service) throw new Invalid('请重新登录小猪账号', 401);
      return await profile(user, service);
    }
  };
}
