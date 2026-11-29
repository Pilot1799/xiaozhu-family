import { openDatabase } from '../shared/database.mjs';

export class Invalid extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// 家庭版：账号存在且未被管理员停用 = 全线可用。服务名 ting/kan/yue 仅作内部标识。
const openRights = disabled => ({
  active: !disabled,
  permanent: true,
  expiresAt: null,
  ...(disabled ? { paused: true } : {})
});

export async function createStore(path, demo, clock = Date.now) {
  const db = await openDatabase(path);
  await db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  `);
  await (await db.prepare('INSERT OR IGNORE INTO settings VALUES (?, ?)')).run('mode', demo ? 'demo' : 'live');
  if ((await (await db.prepare("SELECT value FROM settings WHERE name='mode'")).get()).value !== (demo ? 'demo' : 'live')) {
    await db.close();
    throw new Error('演示与正式环境使用不同的数据库');
  }
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL,
      created_at INTEGER NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS history (
      user_id INTEGER NOT NULL REFERENCES users(id), service TEXT NOT NULL, last_played_at INTEGER NOT NULL,
      PRIMARY KEY(user_id, service)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS playlists (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL,
      contains_track INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE(user_id, name)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL, subject TEXT NOT NULL, at INTEGER NOT NULL
    ) STRICT;
  `);
  const sessionColumns = (await (await db.prepare('PRAGMA table_info(sessions)')).all()).map(c => c.name);
  if (!sessionColumns.includes('parent_token')) await db.exec('ALTER TABLE sessions ADD COLUMN parent_token TEXT REFERENCES sessions(token) ON DELETE CASCADE');
  if (!sessionColumns.includes('service')) await db.exec('ALTER TABLE sessions ADD COLUMN service TEXT');
  if (!sessionColumns.includes('management')) await db.exec('ALTER TABLE sessions ADD COLUMN management INTEGER NOT NULL DEFAULT 0');
  await db.exec('CREATE INDEX IF NOT EXISTS sessions_parent_token ON sessions(parent_token) WHERE parent_token IS NOT NULL');
  await db.exec('PRAGMA user_version = 4');
  const get = async (sql, ...params) => await (await db.prepare(sql)).get(...params);
  const all = async (sql, ...params) => await (await db.prepare(sql)).all(...params);
  const run = async (sql, ...params) => await (await db.prepare(sql)).run(...params);
  const tx = async fn => await db.transaction(fn);
  const audit = async (kind, subject) => await run('INSERT INTO audit(kind,subject,at) VALUES(?,?,?)', kind, String(subject), clock());

  // 家庭版权益：账号存在且未被停用即全线可用。
  async function rights(userId) {
    const row = await get('SELECT disabled FROM users WHERE id=?', userId);
    if (!row) return { ting: { active: false, permanent: false, expiresAt: null }, kan: { active: false, permanent: false, expiresAt: null } };
    const disabled = Boolean(row.disabled);
    return { ting: openRights(disabled), kan: openRights(disabled) };
  }

  async function userCount() {
    return (await get('SELECT count(*) AS n FROM users')).n;
  }

  async function accountActive(userId) {
    const row = await get('SELECT disabled FROM users WHERE id=?', userId);
    return Boolean(row && !row.disabled);
  }

  return {
    db,
    get,
    all,
    run,
    tx,
    audit,
    clock,
    rights,
    userCount,
    accountActive
  };
}
