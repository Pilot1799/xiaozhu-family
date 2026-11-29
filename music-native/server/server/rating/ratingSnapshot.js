"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteRatingSnapshot = exports.restoreRatingSnapshot = exports.readRatingSnapshot = exports.listRatingSnapshots = exports.saveRatingImport = exports.createRatingSnapshot = exports.normalizeRatingMeta = exports.isValidSnapshotId = void 0;
exports.withMetaLock = withMetaLock;
exports.sanitizeRatingCatalog = sanitizeRatingCatalog;
exports.exportRatingBackup = exportRatingBackup;
const ratingMigration_1 = require("./ratingMigration");
const ratingValidation_1 = require("./ratingValidation");
const ratingIdentityLock_1 = require("./ratingIdentityLock");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = require("node:crypto");
const user_1 = require("../../user/index.js");
const data_1 = require("../../user/data.js");
const metaLocks = new Map();
/**
 * 同一用户 subsonic-meta.json 的「读-改-写」串行化锁。
 * 避免 handleSetRating / handleStar / syncDislikeToRating 并发写同一文件互相覆盖。
 */
function withMetaLock(username, task) {
    const prev = metaLocks.get(username) ?? Promise.resolve();
    const run = () => task();
    // 前一个任务无论成功还是失败都要继续，避免一次异常卡死整条队列
    const next = prev.then(run, run);
    const tail = next.then(() => undefined, () => undefined);
    metaLocks.set(username, tail);
    tail.then(() => {
        if (metaLocks.get(username) === tail)
            metaLocks.delete(username);
    });
    return next;
}
const emptyMeta = () => ({ starredAlbums: [], starredArtists: [], starredArtistNames: [], ratings: {} });
const userDir = (username) => node_path_1.default.join(global.lx.userPath, (0, user_1.getUserDirname)(username));
const metaPath = (username) => node_path_1.default.join(userDir(username), 'subsonic-meta.json');
const ratingDir = (username) => node_path_1.default.join(userDir(username), 'rating');
const snapshotDir = (username) => node_path_1.default.join(ratingDir(username), 'snapshot');
const infoPath = (username) => node_path_1.default.join(ratingDir(username), 'snapshotInfo.json');
/**
 * 快照 id 直接来自外部输入（下载/删除/恢复接口的 id 参数、导入时的文件名），
 * 这里统一拒绝路径分隔符与上跳片段，避免拼进 snapshotPath 后发生路径穿越。
 */
const isValidSnapshotId = (id) => {
    if (typeof id !== 'string')
        return false;
    if (!id || id.length > 200)
        return false;
    if (id === '.' || id === '..' || id.includes('..'))
        return false;
    return !/[\\/:*?"<>|]/.test(id);
};
exports.isValidSnapshotId = isValidSnapshotId;
const snapshotPath = (username, id) => {
    if (!(0, exports.isValidSnapshotId)(id))
        throw new Error('Invalid snapshot id');
    return node_path_1.default.join(snapshotDir(username), `snapshot_${id}`);
};
function sanitizeRatingCatalog(value) {
    const catalog = Object.create(null);
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return catalog;
    for (const [id, raw] of Object.entries(value)) {
        if (!raw || typeof raw !== 'object' || ['__proto__', 'constructor', 'prototype'].includes(id))
            continue;
        const row = { id };
        for (const key of ['name', 'singer', 'source', 'albumName', 'albumId', 'interval']) {
            const field = raw[key];
            if (typeof field === 'string' || typeof field === 'number')
                row[key] = String(field).slice(0, 500);
        }
        try {
            const url = new URL(raw.img);
            if (/^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash)
                row.img = url.href;
        }
        catch { }
        catalog[id] = row;
    }
    return catalog;
}
/** 完整导出评分、描述及关联参照；不包含音频，不猜测或覆盖当前文件关联。 */
function exportRatingBackup(username) {
    (0, ratingMigration_1.recoverRatingTransaction)(userDir(username));
    const meta = readMeta(username);
    let catalog = {};
    let tracks = [];
    const catalogFile = node_path_1.default.join(ratingDir(username), 'songs.json');
    if (node_fs_1.default.existsSync(catalogFile))
        catalog = JSON.parse(node_fs_1.default.readFileSync(catalogFile, 'utf8'));
    const registryFile = node_path_1.default.join(userDir(username), 'subsonic-local-registry.json');
    if (node_fs_1.default.existsSync(registryFile))
        tracks = Object.values(JSON.parse(node_fs_1.default.readFileSync(registryFile, 'utf8')).tracks || {});
    return { ...meta, type: 'lxRating_v1', restorePolicy: 'ratings-and-descriptions-current-links', ratingCatalog: sanitizeRatingCatalog(catalog),
        localLinks: [...new Map(tracks.map(t => [t.id, { id: t.id, filename: t.filename, platformId: t.platformId }])).values()] };
}
const normalizeMeta = (data) => ({
    ...(data?.ratingHistory ? { ratingHistory: (0, ratingValidation_1.normalizeRatingHistory)(data.ratingHistory) } : {}),
    ...(data?.ratingCatalog ? { ratingCatalog: sanitizeRatingCatalog(data.ratingCatalog) } : {}),
    ...(Array.isArray(data?.localLinks) ? { localLinks: data.localLinks.filter((x) => x && typeof x.id === 'string' && typeof x.filename === 'string').map((x) => ({ id: x.id, filename: x.filename, platformId: x.platformId })) } : {}),
    ...(data?.ratingOrigins ? { ratingOrigins: data.ratingOrigins } : {}),
    starredAlbums: Array.isArray(data?.starredAlbums) ? data.starredAlbums : [],
    starredArtists: Array.isArray(data?.starredArtists) ? data.starredArtists : [],
    starredArtistNames: Array.isArray(data?.starredArtistNames) ? data.starredArtistNames : [],
    ratings: Object.fromEntries(Object.entries(data?.ratings && typeof data.ratings === 'object' && !Array.isArray(data.ratings) ? data.ratings : {}).filter(([id, value]) => !['__proto__', 'constructor', 'prototype'].includes(id) && Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 5).map(([id, value]) => [id, Number(value)])),
});
/** 供 HTTP 导入入口复用：外部备份（含 lxRating_v1 标记）统一归一化为评分元数据后再落盘 */
exports.normalizeRatingMeta = normalizeMeta;
const readMeta = (username) => {
    (0, ratingMigration_1.recoverRatingTransaction)(userDir(username));
    const file = metaPath(username);
    if (!node_fs_1.default.existsSync(file))
        return emptyMeta();
    try {
        const data = (0, ratingValidation_1.validateRatingStorage)(JSON.parse(node_fs_1.default.readFileSync(file, 'utf8')));
        const catalogFile = node_path_1.default.join(ratingDir(username), 'songs.json');
        const catalog = node_fs_1.default.existsSync(catalogFile) ? JSON.parse(node_fs_1.default.readFileSync(catalogFile, 'utf8')) : {};
        const before = JSON.stringify(data), beforeCatalog = JSON.stringify(catalog);
        const changes = (0, ratingMigration_1.planRatingMigration)(userDir(username), data, catalog);
        if (JSON.stringify(data) !== before)
            changes.set(file, JSON.stringify(data));
        if (JSON.stringify(catalog) !== beforeCatalog)
            changes.set(catalogFile, JSON.stringify(catalog));
        (0, ratingMigration_1.commitRatingFiles)(userDir(username), changes);
        return normalizeMeta(data);
    }
    catch {
        throw new Error('评分文件损坏，已停止操作并保留原文件，请从备份恢复');
    }
};
const writeMeta = (username, meta) => {
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(metaPath(username)), { recursive: true });
    const file = metaPath(username);
    node_fs_1.default.writeFileSync(file + '.restore.tmp', JSON.stringify(meta), 'utf8');
    node_fs_1.default.renameSync(file + '.restore.tmp', file);
};
const readInfo = (username) => {
    try {
        if (node_fs_1.default.existsSync(infoPath(username))) {
            const data = JSON.parse(node_fs_1.default.readFileSync(infoPath(username), 'utf8'));
            if (Array.isArray(data.imported))
                return { imported: data.imported };
        }
    }
    catch { /* ignore */ }
    return { imported: [] };
};
const writeInfo = (username, info) => {
    node_fs_1.default.mkdirSync(ratingDir(username), { recursive: true });
    node_fs_1.default.writeFileSync(infoPath(username), JSON.stringify(info), 'utf8');
};
const ensureDirs = (username) => node_fs_1.default.mkdirSync(snapshotDir(username), { recursive: true });
const md5 = (text) => (0, node_crypto_1.createHash)('md5').update(text).digest('hex');
/** 自动评分快照保留上限：导入快照永久保留，只清理超量的系统快照（保留最新 max 份） */
const cleanupAutoSnapshots = (username) => {
    try {
        const info = readInfo(username);
        const max = Math.max(1, Number((0, data_1.getUserConfig)(username)?.maxSnapshotNum) || Number(global.lx.config.maxSnapshotNum) || 10);
        const entries = node_fs_1.default.readdirSync(snapshotDir(username))
            .filter(file => file.startsWith('snapshot_'))
            .map(file => ({
            id: file.slice('snapshot_'.length),
            mtime: node_fs_1.default.statSync(node_path_1.default.join(snapshotDir(username), file)).mtimeMs,
        }))
            .filter(entry => !info.imported.includes(entry.id))
            .sort((a, b) => b.mtime - a.mtime);
        for (const entry of entries.slice(max)) {
            try {
                node_fs_1.default.unlinkSync(snapshotPath(username, entry.id));
            }
            catch { /* ignore */ }
        }
    }
    catch { /* ignore */ }
};
/** 按当前评分内容生成（或复用）一份系统快照，返回快照 id */
const createRatingSnapshot = async (username) => {
    const meta = exportRatingBackup(username);
    const id = md5(JSON.stringify(meta));
    ensureDirs(username);
    const file = snapshotPath(username, id);
    if (!node_fs_1.default.existsSync(file))
        node_fs_1.default.writeFileSync(file, JSON.stringify(meta), 'utf8');
    else {
        // 复用内容相同的旧快照时刷新 mtime：清理按 mtime 只保留最新 N 份，不刷新会把刚复用的快照当成最旧的删掉
        const now = new Date();
        try {
            node_fs_1.default.utimesSync(file, now, now);
        }
        catch { /* ignore */ }
    }
    cleanupAutoSnapshots(username);
    return id;
};
exports.createRatingSnapshot = createRatingSnapshot;
/** 保存用户导入的评分备份：按原文件名落盘、保留文件时间、显式登记来源 */
const saveRatingImport = async (username, name, meta, time) => {
    ensureDirs(username);
    const file = snapshotPath(username, name);
    node_fs_1.default.writeFileSync(file, JSON.stringify(meta), 'utf8');
    if (time) {
        const date = new Date(time);
        node_fs_1.default.utimesSync(file, date, date);
    }
    const info = readInfo(username);
    if (!info.imported.includes(name)) {
        info.imported.push(name);
        writeInfo(username, info);
    }
};
exports.saveRatingImport = saveRatingImport;
const listRatingSnapshots = async (username) => {
    ensureDirs(username);
    const info = readInfo(username);
    const list = [];
    for (const file of node_fs_1.default.readdirSync(snapshotDir(username))) {
        if (!file.startsWith('snapshot_'))
            continue;
        const id = file.slice('snapshot_'.length);
        try {
            const stat = node_fs_1.default.statSync(snapshotPath(username, id));
            list.push({
                id,
                time: stat.mtimeMs,
                size: stat.size,
                origin: info.imported.includes(id) ? 'imported' : 'auto',
            });
        }
        catch { /* 文件已消失 */ }
    }
    return list.sort((a, b) => b.time - a.time);
};
exports.listRatingSnapshots = listRatingSnapshots;
const readRatingSnapshot = async (username, id) => {
    try {
        const file = snapshotPath(username, id);
        if (!node_fs_1.default.existsSync(file))
            return null;
        return normalizeMeta(JSON.parse(node_fs_1.default.readFileSync(file, 'utf8')));
    }
    catch {
        return null;
    }
};
exports.readRatingSnapshot = readRatingSnapshot;
/** 回滚：把快照内容写回 subsonic-meta.json（Subsonic 每次请求会重新预读该文件，缓存自动刷新） */
const restoreRatingSnapshot = async (username, id) => {
    const meta = await (0, exports.readRatingSnapshot)(username, id);
    if (!meta)
        throw new Error('Rating snapshot not found');
    // 与 Subsonic 的评分/收藏写入共用锁，旧快照的收藏字段不参与恢复。
    await (0, ratingIdentityLock_1.withRatingIdentityLock)(username, () => withMetaLock(username, async () => {
        (0, ratingMigration_1.recoverRatingTransaction)(userDir(username));
        const current = readMeta(username);
        const dir = userDir(username);
        (0, ratingMigration_1.recoverRatingTransaction)(dir);
        const catalogFile = node_path_1.default.join(ratingDir(username), 'songs.json');
        const catalog = meta.ratingCatalog ? sanitizeRatingCatalog(meta.ratingCatalog) : (node_fs_1.default.existsSync(catalogFile) ? JSON.parse(node_fs_1.default.readFileSync(catalogFile, 'utf8')) : {});
        const history = { ...(current.ratingHistory || meta.ratingHistory || {}) };
        for (const key of new Set([...Object.keys(current.ratings), ...Object.keys(meta.ratings)])) {
            const from = current.ratings[key] || 0, to = meta.ratings[key] || 0;
            if (from !== to)
                history[key] = [...(history[key] || []), { from, to, channel: 'snapshot-restore', at: Date.now(), snapshotId: id }].slice(-30);
        }
        const restored = { ...current, ratings: { ...meta.ratings }, ratingOrigins: { ...(meta.ratingOrigins || {}) }, ratingHistory: history };
        const changes = (0, ratingMigration_1.planRatingMigration)(dir, restored, catalog);
        changes.set(catalogFile, JSON.stringify(catalog));
        changes.set(metaPath(username), JSON.stringify(restored));
        (0, ratingMigration_1.commitRatingFiles)(dir, changes);
    }));
};
exports.restoreRatingSnapshot = restoreRatingSnapshot;
const deleteRatingSnapshot = async (username, id) => {
    const file = snapshotPath(username, id);
    if (!node_fs_1.default.existsSync(file))
        return false;
    node_fs_1.default.unlinkSync(file);
    const info = readInfo(username);
    const index = info.imported.indexOf(id);
    if (index >= 0) {
        info.imported.splice(index, 1);
        writeInfo(username, info);
    }
    return true;
};
exports.deleteRatingSnapshot = deleteRatingSnapshot;
