import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { Invalid } from './store.mjs';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const equal = (a, b) => {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
};
const hashPassword = (password, salt = randomBytes(16).toString('hex')) => salt + ':' + scryptSync(password, salt, 64).toString('hex');
const dummy = hashPassword('unused account');
const expiry = 14 * 24 * 60 * 60_000;

export function usernameValue(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{2,39}$/.test(name)) throw new Invalid('用户名须为 3–40 位字母、数字、点、下划线或短横线');
  return name;
}

function validPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128 || /[\0\r\n]/.test(value)) {
    throw new Invalid('密码长度须为 8–128 个字符');
  }
  return value;
}

export function createAccounts(store, { demo, secret }) {
  const issueSession = async (userId, parent = null, service = null) => {
    const token = randomBytes(32).toString('hex');
    await store.run('INSERT INTO sessions(token,user_id,expires_at,parent_token,service) VALUES(?,?,?,?,?)', digest(token), userId, store.clock() + expiry, parent, service);
    return token;
  };
  return {
    expiry,
    issueSession,
    async createOwner(username, password) {
      const result = await store.run(`INSERT INTO users(username,password,created_at,is_admin)
        SELECT ?,?,?,1 WHERE NOT EXISTS (SELECT 1 FROM users)`,
        usernameValue(username), hashPassword(validPassword(password)), store.clock());
      if (!result.changes) throw new Invalid('已初始化，请登录', 409);
      return result.lastInsertRowid;
    },
    async seed(username, password, admin = false) {
      username = usernameValue(username);
      const prior = await store.get('SELECT id,is_admin FROM users WHERE username=?', username);
      if (prior) {
        if (admin && !prior.is_admin) throw new Error('管理账号与现有用户冲突');
        return prior.id;
      }
      return (await store.run('INSERT INTO users(username,password,created_at,is_admin) VALUES(?,?,?,?)', username, hashPassword(validPassword(password)), store.clock(), admin ? 1 : 0)).lastInsertRowid;
    },
    async login(username, password) {
      username = usernameValue(username);
      password = validPassword(password);
      const row = await store.get('SELECT id,password,disabled FROM users WHERE username=?', username);
      const saved = row?.password ?? dummy;
      const candidate = hashPassword(password, saved.split(':')[0]);
      if (!equal(saved, candidate) || !row) throw new Invalid('用户名或密码不正确', 401);
      if (row.disabled) throw new Invalid('账号已停用，请联系管理员', 403);
      return await issueSession(row.id);
    },
    async setPassword(userId, password) {
      const result = await store.run('UPDATE users SET password=? WHERE id=? AND is_admin=0', hashPassword(validPassword(password)), userId);
      if (!result.changes) throw new Invalid('账号不存在', 404);
      await store.run('DELETE FROM sessions WHERE user_id=?', userId);
    },
    async setAdminPassword(userId, password) {
      const result = await store.run('UPDATE users SET password=? WHERE id=?', hashPassword(validPassword(password)), userId);
      if (!result.changes) throw new Invalid('账号不存在', 404);
      await store.run('DELETE FROM sessions WHERE user_id=?', userId);
    },
    async session(token) {
      if (!/^[a-f0-9]{64}$/.test(token ?? '')) return null;
      return (await store.get(`SELECT u.id,u.username,u.is_admin,u.disabled,s.service,s.management
        FROM sessions s JOIN users u ON u.id=s.user_id
        WHERE s.token=? AND s.expires_at>?
        AND (s.parent_token IS NULL OR EXISTS(SELECT 1 FROM sessions p WHERE p.token=s.parent_token AND p.expires_at>?))`, digest(token), store.clock(), store.clock())) ?? null;
    },
    async logout(token) {
      if (/^[a-f0-9]{64}$/.test(token ?? '')) await store.run('DELETE FROM sessions WHERE token=?', digest(token));
    }
  };
}
