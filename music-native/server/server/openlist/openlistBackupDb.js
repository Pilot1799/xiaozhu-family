"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getBackupDb = getBackupDb;
exports.ensureBackupTables = ensureBackupTables;
exports.closeBackupDb = closeBackupDb;
exports.getActiveBackupLocalPaths = getActiveBackupLocalPaths;
exports.upsertBackupFile = upsertBackupFile;
exports.setBackupStatus = setBackupStatus;
exports.getBackupByLocalPath = getBackupByLocalPath;
exports.listBackupByStatus = listBackupByStatus;
exports.listAllBackups = listAllBackups;
exports.getBackupById = getBackupById;
exports.listBackupsByUser = listBackupsByUser;
exports.listBackupsByUserFolder = listBackupsByUserFolder;
exports.upsertAttachment = upsertAttachment;
exports.setAttachmentStatus = setAttachmentStatus;
exports.getAttachmentByLocalPath = getAttachmentByLocalPath;
exports.listAttachments = listAttachments;
exports.linkAttachment = linkAttachment;
exports.unlinkAttachment = unlinkAttachment;
exports.listAttachmentsByUser = listAttachmentsByUser;
exports.deleteAttachmentsForParent = deleteAttachmentsForParent;
exports.countRefsToLocalPath = countRefsToLocalPath;
exports.countLocalPathRefs = countLocalPathRefs;
exports.countRemotePathRefs = countRemotePathRefs;
exports.getLocalFile = getLocalFile;
exports.upsertLocalFile = upsertLocalFile;
exports.localFileExists = localFileExists;
exports.softDeleteLocalFile = softDeleteLocalFile;
exports.softDeleteLocalFileByPath = softDeleteLocalFileByPath;
exports.listAttachmentsToVerify = listAttachmentsToVerify;
exports.listAttachmentsByStatus = listAttachmentsByStatus;
/**
 * OpenList 音频备份 - SQLite 元数据库
 * 记录每个待备份/已备份音频文件的本地路径、远端路径与上传状态。
 * 状态机：pending -> uploading -> completed -> verified（失败记 failed）。
 * 使用 Node 内置 node:sqlite（DatabaseSync），与 sqlite 分支同源。
 */
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_sqlite_1 = require("node:sqlite");
let dbInstance = null;
function getDataPath() {
    const lp = globalThis.lx?.dataPath;
    return typeof lp === 'string' && lp ? lp : node_path_1.default.join(process.cwd(), 'data');
}
function getBackupDb() {
    if (dbInstance)
        return dbInstance;
    const dir = getDataPath();
    if (!node_fs_1.default.existsSync(dir))
        node_fs_1.default.mkdirSync(dir, { recursive: true });
    const dbPath = node_path_1.default.join(dir, 'openlist-backup.db');
    const db = new node_sqlite_1.DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    // WAL 允许多读单写：不设置 busy_timeout 时第二个写事务会立刻抛 SQLITE_BUSY(database is locked)，
    // 多进程共用同一数据目录（多开 dev 实例、备份进程与页面同时写）时会频繁撞锁，这里改为等待重试。
    db.exec('PRAGMA busy_timeout = 8000');
    db.exec(`CREATE TABLE IF NOT EXISTS openlist_backup_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    folder_type TEXT NOT NULL,
    local_path TEXT NOT NULL,
    remote_path TEXT NOT NULL,
    size INTEGER,
    name TEXT,
    source TEXT,
    songmid TEXT,
    quality TEXT,
    mode TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT,
    retry_count INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(user, folder_type, local_path)
  )`);
    // 老库兼容：补齐 mode 列
    try {
        db.exec(`ALTER TABLE openlist_backup_files ADD COLUMN mode TEXT`);
    }
    catch { /* 列已存在 */ }
    // 老库兼容：补齐 retry_count 列
    try {
        db.exec(`ALTER TABLE openlist_backup_files ADD COLUMN retry_count INTEGER DEFAULT 0`);
    }
    catch { /* 列已存在 */ }
    // 软删除支持：deleted_at 标记（NULL 表示未删除）
    try {
        db.exec(`ALTER TABLE openlist_backup_files ADD COLUMN deleted_at INTEGER`);
    }
    catch { /* 列已存在 */ }
    try {
        db.exec(`ALTER TABLE openlist_backup_attachments ADD COLUMN deleted_at INTEGER`);
    }
    catch { /* 列已存在 */ }
    // 远端文件最后编辑时间（来自 OpenList getFileInfo 的 modified）
    try {
        db.exec(`ALTER TABLE openlist_backup_files ADD COLUMN remote_mtime INTEGER`);
    }
    catch { /* 列已存在 */ }
    for (const column of ['local_mtime REAL', 'local_hash TEXT', 'cache_metadata TEXT', 'direction TEXT']) {
        try {
            db.exec(`ALTER TABLE openlist_backup_files ADD COLUMN ${column}`);
        }
        catch { /* 列已存在 */ }
    }
    // 老数据迁移：原本仅 status='deleted'（硬删除）的记录补 deleted_at，保持隐藏
    try {
        db.exec(`UPDATE openlist_backup_files SET deleted_at = updated_at WHERE status = 'deleted' AND deleted_at IS NULL`);
    }
    catch { /* ignore */ }
    try {
        db.exec(`UPDATE openlist_backup_attachments SET deleted_at = updated_at WHERE status = 'deleted' AND deleted_at IS NULL`);
    }
    catch { /* ignore */ }
    db.exec(`CREATE TABLE IF NOT EXISTS openlist_backup_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    backup_file_id INTEGER NOT NULL,
    user TEXT NOT NULL,
    folder_type TEXT NOT NULL,
    local_path TEXT,
    remote_path TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'image',
    size INTEGER,
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    UNIQUE(user, folder_type, local_path)
  )`);
    try {
        db.exec('ALTER TABLE openlist_backup_attachments ADD COLUMN local_hash TEXT');
    }
    catch { /* 已存在 */ }
    // 老库兼容：补齐附件唯一约束（已存在重复行则忽略，手动 upsert 仍能去重）
    try {
        db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_ol_att_uniq ON openlist_backup_attachments(user, folder_type, local_path)');
    }
    catch { /* 列已存在或存在重复行，忽略 */ }
    db.exec(`CREATE TABLE IF NOT EXISTS openlist_attachment_links (
    backup_file_id INTEGER NOT NULL, attachment_id INTEGER NOT NULL,
    PRIMARY KEY (backup_file_id, attachment_id)
  )`);
    db.exec(`INSERT OR IGNORE INTO openlist_attachment_links
    SELECT backup_file_id, id FROM openlist_backup_attachments WHERE deleted_at IS NULL`);
    // 本地文件登记表：记录实际落盘的音频 / 缓存文件，作为「本地是否存在」的权威来源（软删除 deleted_at）
    db.exec(`CREATE TABLE IF NOT EXISTS openlist_local_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    source TEXT,
    folder_type TEXT NOT NULL,
    local_path TEXT NOT NULL,
    filename TEXT,
    file_created_at INTEGER,
    file_modified_at INTEGER,
    size INTEGER,
    deleted_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(user, local_path)
  )`);
    dbInstance = db;
    return db;
}
function ensureBackupTables() {
    getBackupDb();
}
function closeBackupDb() {
    if (dbInstance) {
        dbInstance.close();
        dbInstance = null;
    }
}
const ACTIVE_UPLOAD_STATUSES = ['pending', 'uploading', 'failed'];
/**
 * 返回当前仍有「活跃上传任务」的本地文件路径集合（未软删，且状态为 pending/uploading/failed）。
 * 供 fileCache 缓存清理使用：清理体积超限的缓存时跳过这些文件，
 * 避免本地缓存被清理后 OpenList 上传因「源文件不存在」而失败（error: 本地源文件已不存在...）。
 * completed/verified 不在此列：它们由上传流程在成功后自行清理本地（upload-delete 模式）。
 */
function getActiveBackupLocalPaths(maxRetries = 5) {
    const db = getBackupDb();
    const placeholders = ACTIVE_UPLOAD_STATUSES.map(() => '?').join(',');
    const rows = db.prepare(`SELECT local_path FROM openlist_backup_files WHERE deleted_at IS NULL AND status IN (${placeholders})
      AND (status != 'failed' OR retry_count < ?)`).all(...ACTIVE_UPLOAD_STATUSES, maxRetries);
    const set = new Set();
    for (const r of rows)
        if (r.local_path)
            set.add(r.local_path);
    return set;
}
function upsertBackupFile(input) {
    const db = getBackupDb();
    const now = Date.now();
    const status = input.status ?? 'pending';
    const stmt = db.prepare(`INSERT INTO openlist_backup_files
    (user, folder_type, local_path, remote_path, size, name, source, songmid, quality, mode, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user, folder_type, local_path) DO UPDATE SET
      remote_path = excluded.remote_path,
      size = excluded.size,
      name = excluded.name,
      source = excluded.source,
      songmid = excluded.songmid,
      quality = excluded.quality,
      mode = excluded.mode,
      status = excluded.status,
      updated_at = excluded.updated_at,
      deleted_at = NULL`);
    // 未显式传 name 时，用本地路径的文件名兜底，保证 pending/uploading 记录也能显示文件名（而非整条路径）
    const name = input.name || (input.localPath ? node_path_1.default.basename(input.localPath) : null);
    stmt.run(input.user, input.folderType, input.localPath, input.remotePath, input.size ?? null, name, input.source ?? null, input.songmid ?? null, input.quality ?? null, input.mode ?? null, status, now, now);
    const row = getBackupByLocalPath(input.user, input.folderType, input.localPath);
    db.prepare(`UPDATE openlist_backup_files SET cache_metadata = COALESCE(?, cache_metadata),
    direction = COALESCE(?, direction) WHERE id = ?`).run(input.cacheMetadata ?? null, input.direction ?? null, row.id);
    // 若本地文件已存在则登记到本地文件表（下载/缓存落盘后由各路径登记，此处兜底；文件尚不存在时 upsertLocalFile 自动跳过）
    try {
        upsertLocalFile({ user: input.user, source: input.source, folderType: input.folderType, localPath: input.localPath });
    }
    catch { /* ignore */ }
    return getBackupById(row.id);
}
function setBackupStatus(id, status, opts = {}) {
    const db = getBackupDb();
    const sets = ['status = ?', 'updated_at = ?'];
    const params = [status, Date.now()];
    if (opts.error !== undefined) {
        sets.push('error = ?');
        params.push(opts.error);
    }
    if (opts.size !== undefined) {
        sets.push('size = ?');
        params.push(opts.size);
    }
    if (opts.name !== undefined) {
        sets.push('name = ?');
        params.push(opts.name);
    }
    if (opts.remotePath !== undefined) {
        sets.push('remote_path = ?');
        params.push(opts.remotePath);
    }
    if (opts.retryCount !== undefined) {
        sets.push('retry_count = ?');
        params.push(opts.retryCount);
    }
    if (opts.remoteMtime !== undefined) {
        sets.push('remote_mtime = ?');
        params.push(opts.remoteMtime);
    }
    if (opts.localMtime !== undefined) {
        sets.push('local_mtime = ?');
        params.push(opts.localMtime);
    }
    if (opts.localHash !== undefined) {
        sets.push('local_hash = ?');
        params.push(opts.localHash);
    }
    params.push(id);
    db.prepare(`UPDATE openlist_backup_files SET ${sets.join(', ')} WHERE id = ?`).run(...params);
}
function getBackupByLocalPath(user, folderType, localPath) {
    const db = getBackupDb();
    const row = db.prepare('SELECT * FROM openlist_backup_files WHERE user = ? AND folder_type = ? AND local_path = ?').get(user, folderType, localPath);
    return row ?? null;
}
function listBackupByStatus(status) {
    const db = getBackupDb();
    return db.prepare('SELECT * FROM openlist_backup_files WHERE status = ? AND deleted_at IS NULL ORDER BY updated_at ASC').all(status);
}
function listAllBackups() {
    const db = getBackupDb();
    return db.prepare('SELECT * FROM openlist_backup_files WHERE deleted_at IS NULL ORDER BY updated_at DESC').all();
}
function getBackupById(id) {
    const db = getBackupDb();
    const row = db.prepare('SELECT * FROM openlist_backup_files WHERE id = ?').get(id);
    return row ?? null;
}
function listBackupsByUser(user) {
    const db = getBackupDb();
    return db.prepare('SELECT * FROM openlist_backup_files WHERE user = ? AND deleted_at IS NULL ORDER BY updated_at ASC').all(user);
}
function listBackupsByUserFolder(user, folderType) {
    const db = getBackupDb();
    return db.prepare('SELECT * FROM openlist_backup_files WHERE user = ? AND folder_type = ? AND deleted_at IS NULL ORDER BY updated_at ASC').all(user, folderType);
}
// ---------- 附件（图片/歌词等非音频，依附于媒体文件）----------
function upsertAttachment(input) {
    const db = getBackupDb();
    const now = Date.now();
    const status = input.status ?? 'pending';
    const localPath = input.localPath ?? null;
    // 附件表未声明 (user, folder_type, local_path) 唯一约束，不能依赖 ON CONFLICT；改为先查后写。
    const existing = localPath ? getAttachmentByLocalPath(input.user, input.folderType, localPath) : null;
    if (existing) {
        linkAttachment(input.backupFileId, existing.id);
        db.prepare(`UPDATE openlist_backup_attachments SET
      backup_file_id = ?, user = ?, folder_type = ?, local_path = ?, remote_path = ?,
      category = ?, size = ?, status = ?, updated_at = ?, deleted_at = NULL
      WHERE id = ?`).run(input.backupFileId, input.user, input.folderType, localPath, input.remotePath, input.category ?? 'image', input.size ?? null, status, now, existing.id);
        return getAttachmentByLocalPath(input.user, input.folderType, localPath);
    }
    const info = db.prepare(`INSERT INTO openlist_backup_attachments
    (backup_file_id, user, folder_type, local_path, remote_path, category, size, status, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(input.backupFileId, input.user, input.folderType, localPath, input.remotePath, input.category ?? 'image', input.size ?? null, status, now);
    const id = Number(info.lastInsertRowid);
    linkAttachment(input.backupFileId, id);
    return getAttachmentByLocalPath(input.user, input.folderType, localPath);
}
function setAttachmentStatus(id, status, opts = {}) {
    const db = getBackupDb();
    const sets = ['status = ?', 'updated_at = ?'];
    const params = [status, Date.now()];
    if (opts.error !== undefined) {
        sets.push('error = ?');
        params.push(opts.error);
    }
    if (opts.size !== undefined) {
        sets.push('size = ?');
        params.push(opts.size);
    }
    if (opts.localHash !== undefined) {
        sets.push('local_hash = ?');
        params.push(opts.localHash);
    }
    params.push(id);
    db.prepare(`UPDATE openlist_backup_attachments SET ${sets.join(', ')} WHERE id = ?`).run(...params);
}
function getAttachmentByLocalPath(user, folderType, localPath) {
    if (!localPath)
        return null;
    const db = getBackupDb();
    const row = db.prepare('SELECT * FROM openlist_backup_attachments WHERE user = ? AND folder_type = ? AND local_path = ?').get(user, folderType, localPath);
    return row ?? null;
}
function listAttachments(backupFileId) {
    const db = getBackupDb();
    return db.prepare(`SELECT a.* FROM openlist_backup_attachments a JOIN openlist_attachment_links l ON l.attachment_id = a.id
      WHERE l.backup_file_id = ? AND a.deleted_at IS NULL ORDER BY a.updated_at ASC`).all(backupFileId);
}
function linkAttachment(backupFileId, attachmentId) {
    getBackupDb().prepare('INSERT OR IGNORE INTO openlist_attachment_links VALUES (?, ?)').run(backupFileId, attachmentId);
}
function unlinkAttachment(backupFileId, attachmentId) {
    const db = getBackupDb();
    db.prepare('DELETE FROM openlist_attachment_links WHERE backup_file_id = ? AND attachment_id = ?').run(backupFileId, attachmentId);
    return Number(db.prepare(`SELECT COUNT(*) AS c FROM openlist_attachment_links l
    JOIN openlist_backup_files f ON f.id = l.backup_file_id
    WHERE l.attachment_id = ? AND f.deleted_at IS NULL`).get(attachmentId).c);
}
function listAttachmentsByUser(user) {
    const db = getBackupDb();
    return db.prepare('SELECT * FROM openlist_backup_attachments WHERE user = ? AND deleted_at IS NULL ORDER BY updated_at ASC').all(user);
}
function deleteAttachmentsForParent(backupFileId) {
    const db = getBackupDb();
    db.prepare('DELETE FROM openlist_backup_attachments WHERE backup_file_id = ?').run(backupFileId);
}
/** 统计某本地路径还被多少「活跃备份/附件」引用（排除指定备份行），用于删除本地副本前判断是否安全 */
function countRefsToLocalPath(localPath, excludeBackupId) {
    const db = getBackupDb();
    const a = db.prepare("SELECT COUNT(*) AS c FROM openlist_backup_files WHERE local_path = ? AND id != ? AND status IN ('uploading','completed','verified')").get(localPath, excludeBackupId);
    const b = db.prepare("SELECT COUNT(*) AS c FROM openlist_backup_attachments WHERE local_path = ?").get(localPath);
    return (a?.c || 0) + (b?.c || 0);
}
/** 统计某本地路径还被多少「活跃（未软删除）备份/附件」引用，排除指定的备份行与附件行（用于删除本地副本前安全判断） */
function countLocalPathRefs(localPath, excludeBackupId, excludeAttachmentId) {
    const db = getBackupDb();
    const a = db.prepare('SELECT COUNT(*) AS c FROM openlist_backup_files WHERE local_path = ? AND id != ? AND deleted_at IS NULL').get(localPath, excludeBackupId);
    const b = db.prepare(`SELECT COUNT(*) AS c FROM openlist_backup_attachments a JOIN openlist_attachment_links l ON l.attachment_id = a.id
      JOIN openlist_backup_files f ON f.id = l.backup_file_id
      WHERE a.local_path = ? AND a.deleted_at IS NULL AND f.deleted_at IS NULL
      AND (a.id != ? OR l.backup_file_id != ?)`).get(localPath, excludeAttachmentId, excludeBackupId);
    return (a?.c || 0) + (b?.c || 0);
}
/** 统计某远端路径还被多少「活跃（未软删除）备份/附件」引用，排除指定行（用于删除远端文件前判断是否仍有其它记录引用同一远端文件） */
function countRemotePathRefs(remotePath, excludeBackupId, excludeAttachmentId) {
    const db = getBackupDb();
    const a = db.prepare('SELECT COUNT(*) AS c FROM openlist_backup_files WHERE remote_path = ? AND id != ? AND deleted_at IS NULL').get(remotePath, excludeBackupId);
    const b = db.prepare(`SELECT COUNT(*) AS c FROM openlist_backup_attachments a JOIN openlist_attachment_links l ON l.attachment_id = a.id
      JOIN openlist_backup_files f ON f.id = l.backup_file_id
      WHERE a.remote_path = ? AND a.deleted_at IS NULL AND f.deleted_at IS NULL
      AND (a.id != ? OR l.backup_file_id != ?)`).get(remotePath, excludeAttachmentId, excludeBackupId);
    return (a?.c || 0) + (b?.c || 0);
}
// ---------- 本地文件登记表（openlist_local_files）----------
/** 查询某用户某本地路径的未软删记录 */
function getLocalFile(user, localPath) {
    const db = getBackupDb();
    const row = db.prepare('SELECT * FROM openlist_local_files WHERE user = ? AND local_path = ? AND deleted_at IS NULL').get(user, localPath);
    return row ?? null;
}
/** 登记/更新一条本地文件记录：stat 取得创建/修改时间、文件名、大小；文件不存在则跳过。返回是否成功登记。 */
function upsertLocalFile(input) {
    const lp = input.localPath;
    if (!lp || !node_fs_1.default.existsSync(lp))
        return false;
    let st;
    try {
        st = node_fs_1.default.statSync(lp);
    }
    catch {
        return false;
    }
    const db = getBackupDb();
    const now = Date.now();
    const filename = node_path_1.default.basename(lp);
    const created = (st.birthtimeMs && st.birthtimeMs > 0 && st.birthtimeMs !== st.mtimeMs) ? st.birthtimeMs : st.mtimeMs;
    const modified = st.mtimeMs;
    // 软删除记录仍占用唯一键，重新落盘时应恢复原记录。
    const existing = db.prepare('SELECT id FROM openlist_local_files WHERE user = ? AND local_path = ?').get(input.user, lp);
    if (existing) {
        db.prepare(`UPDATE openlist_local_files SET source = ?, folder_type = ?, filename = ?, file_created_at = ?, file_modified_at = ?, size = ?, deleted_at = NULL, updated_at = ? WHERE id = ?`)
            .run(input.source ?? null, input.folderType, filename, created, modified, st.size, now, existing.id);
    }
    else {
        db.prepare(`INSERT INTO openlist_local_files (user, source, folder_type, local_path, filename, file_created_at, file_modified_at, size, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`)
            .run(input.user, input.source ?? null, input.folderType, lp, filename, created, modified, st.size, now, now);
    }
    return true;
}
/** 某用户某本地路径是否存在未软删的本地文件登记（用于前端展示「本地是否存在」） */
function localFileExists(user, localPath) {
    return !!getLocalFile(user, localPath);
}
/** 软删除指定用户+路径的本地文件登记 */
function softDeleteLocalFile(user, localPath) {
    const db = getBackupDb();
    db.prepare('UPDATE openlist_local_files SET deleted_at = ? WHERE user = ? AND local_path = ? AND deleted_at IS NULL').run(Date.now(), user, localPath);
}
/** 按路径软删（不需用户上下文，供 fileCache 等通用清理调用；仅匹配未软删记录） */
function softDeleteLocalFileByPath(localPath) {
    const db = getBackupDb();
    db.prepare('UPDATE openlist_local_files SET deleted_at = ? WHERE local_path = ? AND deleted_at IS NULL').run(Date.now(), localPath);
}
/** 列出需要二次校验（已上传但未 verified）的附件 */
function listAttachmentsToVerify() {
    const db = getBackupDb();
    return db.prepare("SELECT * FROM openlist_backup_attachments WHERE status IN ('uploading','completed') AND deleted_at IS NULL").all();
}
/** 按状态列出附件（用于卡死回收：pending / 长时间 uploading） */
function listAttachmentsByStatus(status) {
    const db = getBackupDb();
    return db.prepare('SELECT * FROM openlist_backup_attachments WHERE status = ? AND deleted_at IS NULL').all(status);
}
