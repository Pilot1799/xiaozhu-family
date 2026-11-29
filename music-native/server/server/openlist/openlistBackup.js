"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteRestoreTask = exports.cancelRestoreTask = exports.listRestoreTasks = exports.cancelMetadata = exports.cancelIntegrity = void 0;
exports.integrityStatus = integrityStatus;
exports.getOpenlistConnection = getOpenlistConnection;
exports.probeOpenlistConnection = probeOpenlistConnection;
exports.openlistMetadataStatus = openlistMetadataStatus;
exports.startOpenlistMetadata = startOpenlistMetadata;
exports.prepareOpenlistIntegrity = prepareOpenlistIntegrity;
exports.startOpenlistIntegrity = startOpenlistIntegrity;
exports.rollbackRestoreTask = rollbackRestoreTask;
exports.startOpenlistRestore = startOpenlistRestore;
exports.getOpenlistRecoveryHistory = getOpenlistRecoveryHistory;
exports.isOpenlistCacheFirstEnabled = isOpenlistCacheFirstEnabled;
exports.tryRestoreFromOpenlist = tryRestoreFromOpenlist;
exports.resolveOpenlistCacheEntry = resolveOpenlistCacheEntry;
exports.resolveOpenlistCacheDirectUrl = resolveOpenlistCacheDirectUrl;
exports.onFileCached = onFileCached;
exports.triggerBackfillUploadDelete = triggerBackfillUploadDelete;
exports.registerFileCacheSyncHook = registerFileCacheSyncHook;
exports.verifyPending = verifyPending;
exports.getOpenlistRuntimeStatus = getOpenlistRuntimeStatus;
exports.startVerifyScheduler = startVerifyScheduler;
exports.stopVerifyScheduler = stopVerifyScheduler;
exports.restoreOpenlistData = restoreOpenlistData;
exports.runSyncNow = runSyncNow;
exports.listBackups = listBackups;
exports.retryBackup = retryBackup;
exports.deleteOpenlistBackups = deleteOpenlistBackups;
/**
 * OpenList 音频备份 / 同步管理器
 * 衔接：fileCache 落盘钩子 -> 按 per-user 配置判定是否上传 -> 上传(OpenListClient) -> 写入 SQLite。
 *
 * 四种同步模式（按「用户 + 目录」条目独立设置，字段 userBackups[].mode）：
 *  - upload-delete : 上传完成 verified 后删除本地副本，并注销缓存索引（避免应用误判本地仍在）
 *  - upload        : 仅上传，保留本地副本
 *  - sync          : 双向同步（本地新增->上传；远端新增->下载并补缓存；任一侧删除->另一侧级联；同名冲突较新者优先）
 *  - download      : 仅从 OpenList 拉取到本地并补缓存（本地为主，远端有更新时覆盖）
 *
 * 状态机：pending -> uploading -> completed -> verified（失败记 failed，删除记 deleted）。
 * 纯路径（不含域名/URL）存库，供后续定位与下载使用。
 */
const openlistErrors_1 = require("./openlistErrors");
const node_path_1 = __importDefault(require("node:path"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const backupFiles_1 = require("../../utils/backupFiles.js");
const openlistIntegrity_1 = require("./openlistIntegrity");
Object.defineProperty(exports, "cancelIntegrity", { enumerable: true, get: function () { return openlistIntegrity_1.cancelIntegrity; } });
function integrityStatus() {
    const context = integrityContext();
    return (0, openlistIntegrity_1.integrityStatus)(context.files, context.source);
}
const openlistMetadata_1 = require("./openlistMetadata");
Object.defineProperty(exports, "cancelMetadata", { enumerable: true, get: function () { return openlistMetadata_1.cancelMetadata; } });
function metadataSource() { const cfg = getConfig(); return node_crypto_1.default.createHash('sha256').update(JSON.stringify([cfg.endpoint, cfg.root.replace(/\\/g, '/').replace(/\/+$/, '') || '/', cfg.username, cfg.token || cfg.password])).digest('hex'); }
let connectionSource = '';
let connection = { state: 'unknown', checkedAt: 0, lastSuccessAt: 0, nextProbeAt: 0, failures: 0, message: '尚未探测连接' };
let connectionProbe = null;
function getOpenlistConnection() {
    const source = metadataSource();
    if (connectionSource !== source) {
        connectionSource = source;
        connection = { state: 'unknown', checkedAt: 0, lastSuccessAt: 0, nextProbeAt: 0, failures: 0, message: '尚未探测连接' };
    }
    return { ...connection, enabled: getConfig().enable, checking: verifyRunning };
}
async function probeOpenlistConnection() {
    getOpenlistConnection();
    if (connectionProbe)
        return connectionProbe;
    const source = connectionSource, cl = getClient();
    if (!cl)
        return { ...getOpenlistConnection(), state: 'disabled', message: 'OpenList 未启用或连接未配置' };
    connectionProbe = (async () => {
        try {
            await cl.testConnection(10000);
            if (source === metadataSource())
                connection = { state: 'online', checkedAt: Date.now(), lastSuccessAt: Date.now(), nextProbeAt: 0, failures: 0, message: '连接正常，可访问配置的备份目录' };
        }
        catch (error) {
            if (source === metadataSource()) {
                const detail = String(error?.message || error);
                const auth = ['auth', 'permission'].includes((0, openlistErrors_1.openlistError)(error).code);
                const failures = connection.failures + 1;
                connection = { ...connection, state: auth ? 'auth_error' : 'unavailable', checkedAt: Date.now(), failures,
                    nextProbeAt: Date.now() + Math.min(300000, 30000 * 2 ** Math.min(failures - 1, 4)),
                    message: auth ? '认证或访问权限异常，请检查账号、令牌和目录权限' : '暂时无法访问 OpenList，请检查服务、网络或备份目录' };
            }
        }
        return getOpenlistConnection();
    })();
    try {
        return await connectionProbe;
    }
    finally {
        connectionProbe = null;
    }
}
async function connectionReady(cl) {
    if (cl !== getClient() || !getConfig().enable)
        return false;
    const health = getOpenlistConnection();
    if (health.nextProbeAt > Date.now())
        return false;
    if (health.state === 'online' && Date.now() - health.checkedAt < 15000)
        return true;
    return (await probeOpenlistConnection()).state === 'online';
}
async function pauseConnection(error, cl) {
    if (!(0, openlistErrors_1.openlistError)(error).connection)
        return false;
    await probeOpenlistConnection();
    return cl !== getClient() || getOpenlistConnection().state !== 'online';
}
function observeRemote(row, info, error) { (0, openlistMetadata_1.recordRemoteObservation)(metadataSource(), row, info, error); }
function openlistMetadataStatus() { const root = getConfig().root.replace(/\/+$/, '') + '/'; return { ...(0, openlistMetadata_1.metadataStatus)(metadataSource()), total: (0, openlistBackupDb_1.listAllBackups)().filter(row => !row.deleted_at && row.remote_path.startsWith(root)).length }; }
async function startOpenlistMetadata(options) {
    if (!options || !['local', 'remote', 'both'].includes(options.target || ''))
        throw new Error('检查位置无效');
    if (options.ids !== undefined && (!Array.isArray(options.ids) || !options.ids.length || options.ids.some(id => !Number.isSafeInteger(id) || id <= 0)))
        throw new Error('记录范围无效');
    if (options.target !== 'local' && (await probeOpenlistConnection()).state !== 'online')
        throw new Error(getOpenlistConnection().message);
    const ids = options.ids ? new Set(options.ids) : null;
    const cl = getClient(), root = getConfig().root.replace(/\/+$/, '') + '/';
    const rows = (0, openlistBackupDb_1.listAllBackups)().filter(row => !row.deleted_at && (!ids || ids.has(row.id)) && row.remote_path.startsWith(root));
    const source = metadataSource();
    return (0, openlistMetadata_1.startMetadata)(source, rows, options.target, cl, async () => {
        if (source !== metadataSource() || !getConfig().enable)
            throw new Error('连接配置已变化，请重新开始检查');
        const status = getOpenlistConnection();
        return status.nextProbeAt > Date.now() ? false : (await probeOpenlistConnection()).state === 'online';
    });
}
function integrityContext() {
    const cl = getClient();
    if (!cl)
        throw new Error('OpenList 未启用');
    const source = JSON.stringify([getConfig().endpoint, cl.resolveRemotePath('')]);
    const observations = (0, openlistMetadata_1.metadataObservations)(metadataSource());
    const files = new Map();
    for (const row of (0, openlistBackupDb_1.listAllBackups)()) {
        if (row.deleted_at || !['completed', 'verified'].includes(row.status) || !row.remote_path.startsWith(cl.resolveRemotePath('')))
            continue;
        if (row.folder_type === 'data' && (row.name || '').split('/').some((segment) => segment.toLowerCase() === 'test-evidence'))
            continue;
        const observation = observations(row.remote_path);
        const changedAt = observation?.baseline === JSON.stringify([row.size, row.local_hash, row.remote_mtime]) ? observation.changedAt : undefined;
        const type = row.folder_type === 'data' ? (0, backupPolicy_1.backupType)(row.name || '') || 'system' : row.folder_type;
        files.set(row.remote_path, { key: String(row.id), name: row.name || node_path_1.default.basename(row.remote_path), remote: row.remote_path, user: displayBackupUser(row), type, size: row.size || 0, hash: row.local_hash, version: String(row.remote_mtime), changedAt });
        for (const att of (0, openlistBackupDb_1.listAttachments)(row.id)) {
            if (att.deleted_at || !['completed', 'verified'].includes(att.status) || !att.remote_path.startsWith(cl.resolveRemotePath('')))
                continue;
            files.set(att.remote_path, { key: 'a:' + att.id, name: node_path_1.default.posix.basename(att.remote_path), remote: att.remote_path, user: att.user === '_system' ? displayBackupUser(row) : att.user, type, size: att.size || 0, hash: att.local_hash, version: String(att.updated_at) });
        }
    }
    return { cl, source, files: [...files.values()].sort((a, b) => a.remote.localeCompare(b.remote)) };
}
function prepareOpenlistIntegrity(options) {
    const context = integrityContext();
    return (0, openlistIntegrity_1.prepareIntegrity)(context.files, context.source, options);
}
function startOpenlistIntegrity(token) {
    if (syncJob || verifyRunning || manualTransfers || activeUploads || uploadQueue.length)
        throw new Error('OpenList 正在同步或检查，请稍后校验');
    const context = integrityContext(), release = (0, backupPolicy_1.beginCloudRestore)();
    manualTransfers++;
    const done = () => { manualTransfers--; release(); };
    try {
        return (0, openlistIntegrity_1.startIntegrity)(context.cl, context.files, context.source, token, done);
    }
    catch (e) {
        done();
        throw e;
    }
}
const openlistRestoreTasks_1 = require("./openlistRestoreTasks");
Object.defineProperty(exports, "listRestoreTasks", { enumerable: true, get: function () { return openlistRestoreTasks_1.listRestoreTasks; } });
Object.defineProperty(exports, "cancelRestoreTask", { enumerable: true, get: function () { return openlistRestoreTasks_1.cancelRestoreTask; } });
Object.defineProperty(exports, "deleteRestoreTask", { enumerable: true, get: function () { return openlistRestoreTasks_1.deleteRestoreTask; } });
const restoreDependencies_1 = require("../backup/restoreDependencies");
const openlistRecoveryManifest_1 = require("./openlistRecoveryManifest");
function rollbackRestoreTask(id) {
    if (syncJob || verifyRunning || manualTransfers || activeUploads || (0, backupPolicy_1.isCloudBackupRunning)())
        throw new Error('云端正在同步或校验，请稍后回退');
    return (0, openlistRestoreTasks_1.rollbackRestoreTask)(id);
}
function startOpenlistRestore(options, resumeId) {
    if (global.lx.restoreMaintenance)
        throw new Error('请先重启服务退出恢复维护状态');
    const id = resumeId || (0, openlistRestoreTasks_1.createPendingRestoreTask)(options);
    const actual = resumeId ? { ...(0, openlistRestoreTasks_1.readRestoreTask)(id).options, planToken: undefined } : options;
    void restoreOpenlistData({ ...actual, preview: false, resumeTaskId: id }).catch(error => (0, openlistRestoreTasks_1.failRestoreTask)(id, error));
    return id;
}
async function getOpenlistRecoveryHistory() {
    const cl = getClient();
    try {
        return { versions: cl ? await (0, openlistRecoveryManifest_1.listRecoveryVersions)(cl) : [], tasks: (0, openlistRestoreTasks_1.listRestoreTasks)(), warning: cl ? '' : 'OpenList 未启用，仅显示本地任务' };
    }
    catch (error) {
        return { versions: [], tasks: (0, openlistRestoreTasks_1.listRestoreTasks)(), warning: '云端历史暂不可用：' + error.message };
    }
}
const openlistClient_1 = require("./openlistClient");
const fileCache_1 = require("../music/fileCache.js");
const userApi_1 = require("../sources/userApi.js");
const data_1 = require("../../user/data.js");
const user_1 = require("../../user/index.js");
const constants_1 = require("../../constants.js");
const backupPolicy_1 = require("../../utils/backupPolicy.js");
const openlistBackupDb_1 = require("./openlistBackupDb");
/** 失败自动重投的最大次数（超过后该记录保持 failed，需手动重试） */
const MAX_AUTO_RETRIES = 5;
/** 单次上传内置重试次数（覆盖网络抖动 / token 过期） */
const UPLOAD_RETRY_TIMES = 3;
function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}
/** 指数退避：1s, 2s, 4s ... 上限 8s */
function backoffMs(attempt) {
    return Math.min(8000, 1000 * 2 ** (attempt - 1));
}
const AUDIO_EXT = ['mp3', 'flac', 'm4a', 'aac', 'ogg', 'wav', 'ape', 'opus', 'wma', 'alac', 'dsf', 'dff', 'tta', 'wv'];
const NON_AUDIO_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg', 'heic', 'avif', 'jpe', 'tif', 'tiff', 'lrc', 'txt'];
function getConfig() {
    const c = globalThis.lx?.config || {};
    return {
        enable: !!c['openlist.enable'],
        endpoint: normalizeTrailingSlash(c['openlist.endpoint'] || ''),
        username: c['openlist.username'] || '',
        password: c['openlist.password'] || '',
        token: c['openlist.token'] || '',
        root: c['openlist.root'] || '/lx_music',
        verifyInterval: Number(c['openlist.verifyInterval'] || 5),
        includeNonAudio: c['openlist.includeNonAudio'] === true,
        syncInterval: Number(c['openlist.syncInterval'] || 60),
        externalUrl: normalizeTrailingSlash(String(c['openlist.externalUrl'] || c['openlist.endpoint'] || '')),
        backupSystemConfig: c['openlist.backupSystemConfig'] === true,
        userBackups: parseUserBackups(c['openlist.userBackups']),
    };
}
function parseUserBackups(raw) {
    if (!raw)
        return [];
    try {
        const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return Array.isArray(arr) ? arr : [];
    }
    catch {
        return [];
    }
}
/** 去掉结尾斜杠（兼容用户误填的 / 或 \），用于规范化 externalUrl */
const normalizeTrailingSlash = (u) => u.replace(/[\\/]+$/, '');
// 这些 folder_type 属于“应用运行规则/用户数据”（系统配置、歌单与不喜欢快照、统一模型用户数据）。
// 它们的本地副本必须保留：OpenList 的“不保留本地(upload-delete)”对它们不生效，
// 否则删除本地会改变应用运行规则（配置丢失、歌单/快照无法恢复）。见业务约束。
const PROTECTED_LOCAL_TYPES = new Set(['system', 'data', 'list']);
/** 解析条目的有效模式：唯一来源为条目显式 mode；未配置时默认 upload（保留本地）。
 *  「上传后删除本地」只能由显式 mode === 'upload-delete' 表达，不再有全局兜底开关。 */
function effectiveMode(entry, _cfg) {
    return entry.mode || 'upload';
}
/** 从已有备份行推断其模式（用于验证/删除环节）。
 *  受保护类型（系统配置/歌单与不喜欢快照/统一模型用户数据）禁止 upload-delete：
 *  即便条目显式设为 upload-delete 或历史行残留该值，也回退为 upload，确保本地配置与快照永不被删除。
 *  其余类型（cache/music）维持原语义，仅显式 upload-delete 会删本地。 */
function effectiveModeFromRow(row, cfg) {
    const derive = () => {
        const entry = cfg.userBackups.find(u => u.user === row.user && u.enabled);
        if (entry)
            return effectiveMode(entry, cfg);
        if (row.mode)
            return row.mode;
        return 'upload';
    };
    if (PROTECTED_LOCAL_TYPES.has(row.folder_type)) {
        const m = derive();
        return m === 'upload-delete' ? 'upload' : m;
    }
    return derive();
}
function normalizeUser(u) {
    return (u && u !== '_open' && u !== 'default') ? u : '_open';
}
function isAudio(name) {
    const ext = (node_path_1.default.extname(name).split('.').pop() || '').toLowerCase();
    return AUDIO_EXT.includes(ext);
}
function categoryOf(ext) {
    const e = ext.toLowerCase();
    if (['lrc', 'txt'].includes(e))
        return 'lyric';
    if (NON_AUDIO_EXT.includes(e))
        return 'image';
    return 'other';
}
/** 将 OpenList 的 modified 字符串解析为毫秒时间戳；无法解析则返回 null */
function parseMod(e) {
    if (!e)
        return null;
    const t = Date.parse(e);
    return Number.isNaN(t) ? null : t;
}
let client = null;
let clientSig = '';
let verifyTimer = null;
let verifyRunning = false;
let syncTimer = null;
let schedulerSignature = '';
let syncJob = null;
let manualTransfers = 0;
function hashFile(localPath) {
    return (0, backupFiles_1.hashBackupFile)(localPath);
}
async function remoteMatchesBackup(cl, row, remotePath) {
    if (!row.local_hash)
        return false;
    try {
        return (await cl.getFileInfo(remotePath)).size === row.size;
    }
    catch (e) {
        if (e instanceof openlistClient_1.OpenListNotFoundError)
            return false;
        throw e;
    }
}
function folderEnabled(user, folder, cfg = getConfig()) {
    const entry = cfg.userBackups.find(u => u.user === user && u.enabled);
    if (!entry)
        return user === '_system' && cfg.backupSystemConfig;
    return folder === 'cache' ? (global.lx.config['backup.openlist.types'] !== undefined ? entry.backupCache === true : entry.backupCache !== false) : folder === 'music' ? entry.backupDownload !== false : entry.backupSnapshot !== false;
}
function rowEnabled(row, cfg = getConfig()) {
    if (row.folder_type === 'data') {
        const relative = row.remote_path.split('/_data/')[1];
        const type = relative ? (0, backupPolicy_1.backupType)(relative) : null;
        return cfg.enable && row.user === '_system' && !!type && (0, backupPolicy_1.getBackupTypes)('openlist', global.lx.config).includes(type);
    }
    if (row.folder_type === 'list') {
        return cfg.enable && (global.lx.config['backup.openlist.types'] === undefined || (0, backupPolicy_1.getBackupTypes)('openlist', global.lx.config).includes('snapshots'));
    }
    // 启用统一数据备份后，不再执行旧音乐/快照记录的上传即删策略。
    if (global.lx.config['backup.openlist.types'] !== undefined && row.folder_type !== 'cache')
        return false;
    return cfg.enable && folderEnabled(row.user, row.folder_type, cfg);
}
// 数据记录的相对路径稳定；切换挂载目录后，上传重试必须使用当前目标。
// 下载记录仍指向原副本，不能擅自改变恢复来源。
function currentUploadRow(row, cl) {
    if (row.folder_type !== 'data' || row.direction === 'download')
        return row;
    const relative = row.name || row.remote_path.split('/_data/')[1];
    if (!relative || !(0, backupPolicy_1.backupType)(relative))
        return row;
    const remotePath = cl.resolveRemotePath('_data/' + relative);
    if (remotePath === row.remote_path)
        return row;
    (0, openlistBackupDb_1.setBackupStatus)(row.id, 'pending', { remotePath, error: null, retryCount: 0 });
    return (0, openlistBackupDb_1.getBackupById)(row.id);
}
function getClient() {
    const cfg = getConfig();
    if (!cfg.enable || !cfg.endpoint) {
        client = null;
        clientSig = '';
        return null;
    }
    // 按配置签名缓存客户端：签名未变时复用，变化时才重建
    const sig = [cfg.endpoint, cfg.username, cfg.password, cfg.token, cfg.root].join('|');
    if (client && clientSig === sig)
        return client;
    client = new openlistClient_1.OpenListClient({
        endpoint: cfg.endpoint,
        username: cfg.username,
        password: cfg.password,
        token: cfg.token,
        root: cfg.root,
    });
    clientSig = sig;
    return client;
}
/**
 * 解析某用户某目录类型的实际备份目录：
 *  - 对应开关（backupDownload/backupCache）显式为 false → 返回 null，表示不备份该目录；
 *  - 旧版显式填写的 downloadDir/cacheDir 若存在则继续沿用（向后兼容）；
 *  - 否则复用 fileCache.getCacheDir，得到应用真正写入缓存/下载文件的目录（与本地结构一致）。
 *    注意：缓存/下载目录不一定在 dataPath 下，可能位于运行目录（如 /server/cache/<user>）或
 *    data 根（data/cache/<user>），必须以应用自身的目录解析为准，不能自行拼接。
 */
function resolveSnapshotDir(user) {
    const backupPathConf = (global.lx.config['snapshot.backupPath'] || '').trim();
    let dir;
    if (backupPathConf) {
        const base = node_path_1.default.isAbsolute(backupPathConf) ? backupPathConf : node_path_1.default.join(global.lx.dataPath, backupPathConf);
        dir = node_path_1.default.join(base, user, constants_1.File.listSnapshotDir);
    }
    else {
        const userDir = node_path_1.default.join(global.lx.userPath, (0, data_1.getUserDirname)(user));
        dir = node_path_1.default.join(userDir, constants_1.File.listDir, constants_1.File.listSnapshotDir);
    }
    try {
        node_fs_1.default.mkdirSync(dir, { recursive: true });
    }
    catch { /* ignore */ }
    return dir;
}
function resolveUserDir(entry, folderType, _cfg) {
    if (folderType === 'list') {
        if (entry.backupSnapshot === false)
            return null;
        return resolveSnapshotDir(entry.user);
    }
    if (folderType === 'music' && entry.backupDownload === false)
        return null;
    if (folderType === 'cache' && entry.backupCache === false)
        return null;
    if (folderType === 'cache' && global.lx.config['backup.openlist.types'] !== undefined && entry.backupCache !== true)
        return null;
    const legacy = folderType === 'music' ? entry.downloadDir : entry.cacheDir;
    if (legacy && node_fs_1.default.existsSync(legacy))
        return legacy;
    try {
        return (0, fileCache_1.getCacheDir)(entry.user, folderType === 'music');
    }
    catch {
        return null;
    }
}
/** 所有真实用户（含系统用户 _open），用于快照类备份对所有用户生效，不受 userBackups 勾选限制。 */
function getAllUserNames() {
    const names = [];
    const users = global.lx.config.users;
    if (Array.isArray(users))
        for (const u of users)
            if (u && u.name)
                names.push(u.name);
    if (!names.includes('_open'))
        names.push('_open');
    return names;
}
/** Resolve display ownership without rewriting the internal _system database identity. */
function resolveUsernameFromPath(value) {
    if (!value)
        return null;
    const normalized = String(value).replace(/\\/g, '/');
    const dataRoot = node_path_1.default.resolve(global.lx.dataPath).replace(/\\/g, '/') + '/';
    const inDataRoot = process.platform === 'win32' ? normalized.toLowerCase().startsWith(dataRoot.toLowerCase()) : normalized.startsWith(dataRoot);
    const relative = inDataRoot ? normalized.slice(dataRoot.length)
        : normalized.includes('/_data/') ? normalized.slice(normalized.lastIndexOf('/_data/') + 7)
            : normalized;
    // Source files have an extra namespace segment; match it before generic users/.
    const match = /^(?:users\/source|music|_snapshots|users)\/([^/]+)\//.exec(relative);
    if (!match)
        return null;
    const directory = match[1];
    if (directory === '_open')
        return '_open';
    // Build from current accounts so additions, removals and renames do not use stale mappings.
    const names = getAllUserNames();
    if (names.includes(directory))
        return directory;
    for (const name of names) {
        try {
            if ((0, data_1.getUserDirname)(name) === directory)
                return name;
        }
        catch { /* Unknown account. */ }
    }
    return null;
}
function displayBackupUser(row) {
    if (row.user !== '_system')
        return row.user;
    return resolveUsernameFromPath(row.folder_type === 'data' ? row.name : null)
        || resolveUsernameFromPath(row.local_path) || resolveUsernameFromPath(row.remote_path) || '_system';
}
/** 解析某用户 dislike 快照目录（与歌单快照同一 snapshot.backupPath 体系，但使用独立的 dislike/snapshot 子目录，避免互相覆盖）。 */
function resolveDislikeSnapshotDir(user) {
    const backupPathConf = (global.lx.config['snapshot.backupPath'] || '').trim();
    let dir;
    if (backupPathConf) {
        const base = node_path_1.default.isAbsolute(backupPathConf) ? backupPathConf : node_path_1.default.join(global.lx.dataPath, backupPathConf);
        dir = node_path_1.default.join(base, user, constants_1.File.dislikeDir, constants_1.File.dislikeSnapshotDir);
    }
    else {
        const userDir = node_path_1.default.join(global.lx.userPath, (0, data_1.getUserDirname)(user));
        dir = node_path_1.default.join(userDir, constants_1.File.dislikeDir, constants_1.File.dislikeSnapshotDir);
    }
    try {
        node_fs_1.default.mkdirSync(dir, { recursive: true });
    }
    catch { /* ignore */ }
    return dir;
}
/** 上传单个用户某类快照目录（list 或 dislike）到 OpenList，folder_type 仍记 'list'（复用旧表字段，避免 schema 变更）。 */
async function backupUserSnapshotKind(cl, cfg, summary, user, kind) {
    const dir = kind === 'list' ? resolveSnapshotDir(user) : resolveDislikeSnapshotDir(user);
    if (!dir || !node_fs_1.default.existsSync(dir))
        return;
    for (const lp of walkLocal(dir, 'list')) {
        const rel = node_path_1.default.relative(dir, lp).replace(/\\/g, '/');
        // 传统布局下 dislike 快照置于 user/list/dislike/ 子目录，与歌单快照区分；统一数据模式（selectedData）不走此路。
        const remoteSub = kind === 'dislike' ? 'dislike/' : '';
        const remotePath = cl.resolveRemotePath(`${user}/list/${remoteSub}${rel}`);
        const existing = (0, openlistBackupDb_1.getBackupByLocalPath)(user, 'list', lp);
        if ((existing?.deleted_at || existing?.status === 'deleted') && !localChanged(existing))
            continue;
        if (existing && enqueuedIds.has(`f:${existing.id}`))
            continue;
        if (existing?.status === 'completed' && existing.remote_path === remotePath && !localChanged(existing) && await remoteMatchesBackup(cl, existing, remotePath))
            continue;
        if (existing?.status === 'failed' && existing.retry_count >= MAX_AUTO_RETRIES && existing.remote_path === remotePath)
            continue;
        if (existing?.status === 'verified' && existing.remote_path === remotePath && !localChanged(existing)) {
            try {
                const remote = await cl.getFileInfo(remotePath);
                const modified = parseMod(remote.modified);
                if (remote.size === existing.size && (modified == null || existing.remote_mtime == null || modified === existing.remote_mtime) && await remoteMatchesBackup(cl, existing, remotePath))
                    continue;
            }
            catch (e) {
                if (!(e instanceof openlistClient_1.OpenListNotFoundError)) {
                    summary.errors.push(rel + ': ' + (e?.message || e));
                    continue;
                }
            }
        }
        const row = (0, openlistBackupDb_1.upsertBackupFile)({ user, folderType: 'list', localPath: lp, remotePath, name: rel, mode: 'upload', direction: 'upload', status: 'pending' });
        enqueueUpload(row, cl, 'upload');
        summary.uploaded++;
    }
}
/** 对所有真实用户备份歌单与不喜欢快照（传统模式下脱离 userBackups 用户勾选；统一数据模式下仅在手动 folder='list' 时补充）。 */
async function backupAllSnapshots(cl, cfg, summary, opts) {
    if (opts.folder && opts.folder !== 'list')
        return;
    for (const user of getAllUserNames()) {
        if (opts.user && user !== opts.user)
            continue;
        await backupUserSnapshotKind(cl, cfg, summary, user, 'list');
        await backupUserSnapshotKind(cl, cfg, summary, user, 'dislike');
    }
}
function isSubPath(child, parent) {
    const np = node_path_1.default.normalize(parent);
    const nc = node_path_1.default.normalize(child);
    return nc === np || nc.startsWith(np + node_path_1.default.sep);
}
// ---------- 缓存索引联动 ----------
/** 删除本地文件时注销缓存条目，避免应用误判本地文件仍存在 */
function removeLocalCache(row) {
    const uid = normalizeUser(row.user);
    if (row.songmid) {
        (0, fileCache_1.unregisterOpenListCacheFile)(uid, row.songmid, row.folder_type, row.quality || undefined);
    }
}
/**
 * 下载/同步把远端文件落到本地后，登记为缓存条目，使应用能当作缓存文件使用。
 * 以「文件名(去扩展名)」作为缓存 id（v1 最佳努力；若远端文件名遵循命名约定则可被正确匹配）。
 * 返回用于回填备份行的 songmid。
 */
function registerDownloadedCache(user, folderType, localPath) {
    const base = node_path_1.default.basename(localPath);
    const ext = node_path_1.default.extname(base);
    const row = (0, openlistBackupDb_1.getBackupByLocalPath)(user, folderType, localPath);
    let metadata = {};
    try {
        metadata = JSON.parse(row?.cache_metadata || '{}');
    }
    catch { /* 旧记录无元数据 */ }
    // 优先使用上传记录里的规范化歌曲 ID，避免以文件名生成的缓存键无法匹配
    const id = (row && row.songmid) ? row.songmid : base.slice(0, Math.max(0, base.length - ext.length));
    let size = 0;
    let mtime = Date.now();
    try {
        const st = node_fs_1.default.statSync(localPath);
        size = st.size;
        mtime = st.mtimeMs;
    }
    catch { /* ignore */ }
    (0, fileCache_1.registerOpenListCacheFile)(normalizeUser(user), {
        id,
        songmid: id,
        ...metadata,
        name: metadata.name || id,
        singer: metadata.singer || '',
        album: metadata.album || '',
        albumId: metadata.albumId || '',
        img: metadata.img || '',
        interval: metadata.interval || 0,
        // source 与 quality 均从 openlist_backup_files 回填（上传时已持久化原始音源平台与音质），
        // 恢复后的缓存条目同时保留准确来源与音质，供按平台解析与精确音质检索的请求使用
        source: row?.source || '',
        requestedSource: metadata.requestedSource || '',
        downloadSource: metadata.downloadSource || '',
        sourceName: metadata.sourceName || '',
        origin: 'openlist',
        quality: row?.quality || 'unknown',
        filename: node_path_1.default.relative((0, fileCache_1.getCacheDir)(user, folderType === 'music'), localPath).replace(/\\/g, '/'),
        folder: folderType,
        mtime,
        size,
        ext: ext.replace('.', ''),
        hasCover: metadata.hasCover || false,
        hasLyric: metadata.hasLyric || false,
        audioContainer: metadata.audioContainer || '',
        bitrate: metadata.bitrate || 0,
        sampleRate: metadata.sampleRate || 0,
        bitDepth: metadata.bitDepth || 0,
        nativeIds: metadata.nativeIds,
    }, folderType);
    return id;
}
// ---------- 上传（含附件）----------
/**
 * 本地源文件缺失时，按记录中保存的 source/songmid/quality 从音源重新拉取音频到 local_path。
 * 缓存目录为容器临时层（重启/重建会清空），文件可能在上传前被清理；此函数使上传具备自愈能力。
 * 无法重拉（缺元信息或音源不可达）时返回 false。
 */
async function refetchLocalFile(row) {
    if (!row.local_path || !row.source || !row.songmid)
        return false;
    try {
        const base = row.name
            ? String(row.name).replace(/\.[^.]+$/, '')
            : node_path_1.default.basename(row.local_path, node_path_1.default.extname(row.local_path));
        const songInfo = { source: row.source, songmid: row.songmid, name: base, songname: base, singer: '' };
        const r = await (0, userApi_1.callUserApiGetMusicUrl)(row.source, songInfo, row.quality || 'flac', row.user);
        if (!r || !r.url)
            return false;
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(row.local_path), { recursive: true });
        const resp = await fetch(r.url, { signal: AbortSignal.timeout(300000) });
        if (!resp.ok)
            return false;
        const buf = Buffer.from(await resp.arrayBuffer());
        node_fs_1.default.writeFileSync(row.local_path, buf);
        (0, openlistBackupDb_1.upsertLocalFile)({ user: row.user, source: row.source, folderType: row.folder_type, localPath: row.local_path });
        return node_fs_1.default.existsSync(row.local_path);
    }
    catch {
        return false;
    }
}
async function uploadOne(row, cl, mode, retries = UPLOAD_RETRY_TIMES) {
    row = currentUploadRow(row, cl);
    if (!await connectionReady(cl)) {
        (0, openlistBackupDb_1.setBackupStatus)(row.id, 'pending');
        return false;
    }
    if (!rowEnabled(row) || (0, openlistBackupDb_1.getBackupById)(row.id)?.deleted_at)
        return false;
    // 本地源文件缺失时尝试按源重新拉取（缓存被清理 / 容器重建导致丢失 -> ENOENT 自愈）
    if (!row.local_path || !node_fs_1.default.existsSync(row.local_path)) {
        const ok = await refetchLocalFile(row);
        if (!ok) {
            (0, openlistBackupDb_1.setBackupStatus)(row.id, 'failed', {
                error: '本地源文件已不存在且无法从音源重新下载（缓存已被清理），请重新播放该歌曲后再试',
                retryCount: (row.retry_count || 0) + 1,
            });
            return false;
        }
    }
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            (0, openlistBackupDb_1.setBackupStatus)(row.id, 'uploading', { error: null });
            const before = node_fs_1.default.statSync(row.local_path);
            const localHash = hashFile(row.local_path);
            await cl.mkdir(node_path_1.default.posix.dirname(row.remote_path));
            const info = await cl.upload(row.local_path, row.remote_path);
            const after = node_fs_1.default.statSync(row.local_path);
            if (before.mtimeMs !== after.mtimeMs || before.size !== after.size || localHash !== hashFile(row.local_path) || info.size !== after.size) {
                throw new Error('上传期间本地文件发生变化或远端大小不一致，保留本地文件');
            }
            if ((0, openlistBackupDb_1.getBackupById)(row.id)?.deleted_at)
                return false;
            (0, openlistBackupDb_1.setBackupStatus)(row.id, 'completed', {
                size: info.size,
                name: row.folder_type === 'data' ? row.name : info.name || node_path_1.default.basename(row.remote_path),
                remotePath: row.remote_path,
                localMtime: after.mtimeMs,
                localHash,
                remoteMtime: parseMod(info.modified),
                error: null,
                retryCount: 0,
            });
            return true;
        }
        catch (e) {
            if (await pauseConnection(e, cl)) {
                (0, openlistBackupDb_1.setBackupStatus)(row.id, 'pending', { error: null });
                return false;
            }
            if (attempt >= retries) {
                (0, openlistBackupDb_1.setBackupStatus)(row.id, 'failed', { error: String(e?.message || e), retryCount: (row.retry_count || 0) + 1 });
                return false;
            }
            await sleep(backoffMs(attempt));
        }
    }
    return false;
}
/**
 * 单文件从远端下载到本地（download / sync 模式），并补登记缓存索引。
 * 与 uploadOne 对称，失败记为 failed（带重试计数）。
 */
async function downloadOne(row, cl, mode, metadata) {
    if (!await connectionReady(cl)) {
        (0, openlistBackupDb_1.setBackupStatus)(row.id, 'pending');
        return false;
    }
    if (!rowEnabled(row) || (0, openlistBackupDb_1.getBackupById)(row.id)?.deleted_at)
        return false;
    try {
        (0, openlistBackupDb_1.setBackupStatus)(row.id, 'uploading');
        if (!metadata && row.direction === 'download') {
            const manifest = await (0, openlistRecoveryManifest_1.readRecoveryManifest)(cl);
            const prefix = cl.resolveRemotePath(row.user + '/' + row.folder_type + '/');
            metadata = manifest?.cache.find(item => item.user === row.user && item.folder === row.folder_type && row.remote_path === prefix + item.relative);
        }
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(row.local_path), { recursive: true });
        await cl.download(row.remote_path, row.local_path, undefined, undefined, metadata?.hash);
        const info = await cl.getFileInfo(row.remote_path);
        (0, openlistBackupDb_1.upsertLocalFile)({ user: row.user, source: row.source, folderType: row.folder_type, localPath: row.local_path });
        const isAud = isAudio(row.local_path);
        let size = 0;
        try {
            size = node_fs_1.default.statSync(row.local_path).size;
        }
        catch { /* ignore */ }
        if (isAud) {
            const id = registerDownloadedCache(row.user, row.folder_type, row.local_path);
            (0, openlistBackupDb_1.setBackupStatus)(row.id, 'verified', { size, remotePath: row.remote_path });
            await downloadAttachmentsForFile(row, cl, metadata);
        }
        else if (row.folder_type === 'list') {
            (0, openlistBackupDb_1.setBackupStatus)(row.id, 'verified', { size, remotePath: row.remote_path });
            try {
                (0, user_1.getUserSpace)(row.user).listManage.snapshotDataManage.updateSnapshotDir();
            }
            catch { /* ignore */ }
        }
        else {
            (0, openlistBackupDb_1.setBackupStatus)(row.id, 'completed', { size, remotePath: row.remote_path });
        }
        (0, openlistBackupDb_1.setBackupStatus)(row.id, 'verified', { size, remoteMtime: parseMod(info.modified), localMtime: node_fs_1.default.statSync(row.local_path).mtimeMs, localHash: hashFile(row.local_path), error: null, retryCount: 0 });
        return true;
    }
    catch (e) {
        if (await pauseConnection(e, cl)) {
            (0, openlistBackupDb_1.setBackupStatus)(row.id, 'pending', { error: null });
            return false;
        }
        (0, openlistBackupDb_1.setBackupStatus)(row.id, 'failed', { error: String(e?.message || e), retryCount: (row.retry_count || 0) + 1 });
        return false;
    }
}
/**
 * 单文件恢复时，按 backup_file_id 把关联附件（封面/歌词等）一并下载到音频旁。
 * 仅在附件记录存在时生效（上传侧需 openlist.includeNonAudio 才会登记附件），默认无副作用。
 * 已存在的本地附件直接登记、跳过下载，保证幂等。
 */
async function downloadAttachmentsForFile(row, cl, metadata) {
    let atts = [];
    try {
        atts = (0, openlistBackupDb_1.listAttachments)(row.id);
    }
    catch {
        return;
    }
    if (!atts.length)
        return;
    const audioDir = node_path_1.default.dirname(row.local_path);
    for (const att of atts) {
        if (!att.remote_path)
            continue;
        const localPath = att.local_path && node_path_1.default.isAbsolute(att.local_path)
            ? att.local_path
            : node_path_1.default.join(audioDir, node_path_1.default.basename(att.remote_path));
        try {
            const expected = metadata?.attachments.find(a => att.remote_path.endsWith('/' + a.relative))?.hash;
            if (!node_fs_1.default.existsSync(localPath) || (expected && hashFile(localPath) !== expected)) {
                node_fs_1.default.mkdirSync(node_path_1.default.dirname(localPath), { recursive: true });
                await cl.download(att.remote_path, localPath, undefined, undefined, expected);
            }
            (0, openlistBackupDb_1.upsertLocalFile)({ user: row.user, source: row.source, folderType: row.folder_type, localPath });
            (0, openlistBackupDb_1.setAttachmentStatus)(att.id, 'verified', expected ? { localHash: expected } : {});
        }
        catch (e) {
            // 附件失败不应阻断主音频恢复
            console.warn('[openlist-backup] 附件恢复失败:', att.remote_path, e?.message || e);
            if (metadata)
                throw e;
        }
    }
}
/** 跨 Web/Subsonic 的 OpenList 播放来源总开关；旧配置只作迁移兼容。 */
function isOpenlistCacheFirstEnabled() {
    const c = globalThis.lx?.config;
    if (!c)
        return false;
    return c['openlist.playback.enable'] === true || (c['openlist.playback.enable'] === undefined && c['subsonic.playCacheFirst'] !== false && c['subsonic.playCacheFirstUseOpenlist'] === true);
}
/** 在 OpenList 备份中按「确定性缓存文件名 base」匹配 verified/completed 记录 */
function findOpenlistBackupRow(user, folderType, baseName) {
    const rows = (0, openlistBackupDb_1.listBackupsByUserFolder)(user, folderType);
    for (const row of rows) {
        if (row.status !== 'verified' && row.status !== 'completed')
            continue;
        if (!row.remote_path)
            continue;
        const rowBase = node_path_1.default.basename(row.local_path, node_path_1.default.extname(row.local_path));
        if (rowBase !== baseName)
            continue;
        return row;
    }
    return null;
}
/**
 * 缓存未命中时，先查 OpenList 是否已有该文件的 verified 备份；有则直接取回到缓存目录并登记，
 * 跳过原始平台的回源下载与重新上传（环路/带宽规避）。按「缓存路径 base」匹配（缓存路径是确定性的）。
 * 命中返回 { size }，未命中/禁用/失败返回 null（调用方继续走原始下载）。
 */
async function tryRestoreFromOpenlist(user, folderType, dir, baseName, quality, signal) {
    const cfg = getConfig();
    if (!cfg.enable || !isOpenlistCacheFirstEnabled() || !folderEnabled(user, folderType, cfg))
        return null;
    const row = findOpenlistBackupRow(user, folderType, baseName);
    if (!row)
        return null;
    try {
        const cl = getClient();
        if (!cl)
            return null;
        const ext = node_path_1.default.extname(row.local_path) || node_path_1.default.extname(row.remote_path) || '';
        const finalPath = node_path_1.default.join(dir, baseName + ext);
        // 自定义目标目录不应复用另一目录的索引或附件绝对路径。
        if (node_path_1.default.resolve(finalPath) !== node_path_1.default.resolve(row.local_path))
            return null;
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(finalPath), { recursive: true });
        await cl.download(row.remote_path, finalPath, signal, undefined, row.local_hash || undefined);
        if (signal?.aborted)
            return null;
        (0, openlistBackupDb_1.upsertLocalFile)({ user, source: row.source, folderType, localPath: finalPath });
        registerDownloadedCache(user, folderType, finalPath);
        await downloadAttachmentsForFile(row, cl);
        let size = 0;
        try {
            size = node_fs_1.default.statSync(finalPath).size;
        }
        catch { /* ignore */ }
        return { size };
    }
    catch (e) {
        console.warn('[openlist-backup] 缓存未命中时从 OpenList 取回失败:', row.remote_path, e?.message || e);
        return null;
    }
}
/**
 * 缓存未命中且开启「优先使用 OpenList」时，返回该文件的最佳直链给客户端：
 *  - 网盘支持直链（raw_url 存在）→ 返回网盘直链
 *  - 否则用外网 url 拼接 /d/<remote_path>（外网 url 缺省等于内网 endpoint）
 * 未匹配/未开启/失败返回 null（调用方继续走原始回源）。
 */
const playbackLinks = new Map();
function waitPlaybackLink(pending, signal) {
    if (!signal)
        return pending;
    if (signal.aborted)
        return Promise.resolve(null);
    return new Promise(resolve => {
        const done = (value) => { signal.removeEventListener('abort', stop); resolve(value); };
        const stop = () => done(null);
        signal.addEventListener('abort', stop, { once: true });
        pending.then(done, () => done(null));
    });
}
async function resolveOpenlistCacheEntry(user, folderType, baseName, song, signal) {
    const cfg = getConfig();
    if (signal?.aborted)
        return null;
    if (!cfg.enable)
        return null;
    if (!folderEnabled(user, folderType, cfg))
        return null;
    if (!isOpenlistCacheFirstEnabled())
        return null;
    const row = song ? (0, openlistBackupDb_1.listBackupsByUserFolder)(user, folderType).find(r => ['verified', 'completed'].includes(r.status) && r.songmid === song.id && r.source === song.source && r.quality === song.quality) || findOpenlistBackupRow(user, folderType, baseName) : findOpenlistBackupRow(user, folderType, baseName);
    if (!row)
        return null;
    try {
        const cl = getClient();
        if (!cl)
            return null;
        if (!row.remote_path.startsWith(cl.resolveRemotePath('')))
            return null;
        const key = node_crypto_1.default.createHash('sha256').update(JSON.stringify([cfg.endpoint, cfg.token, cfg.root, user, row.remote_path, row.local_hash, row.updated_at])).digest('hex');
        const old = playbackLinks.get(key);
        if (old && old.until > Date.now())
            return await waitPlaybackLink(old.pending, signal);
        for (const [key, item] of playbackLinks)
            if (item.until < Date.now())
                playbackLinks.delete(key);
        if (playbackLinks.size > 1000)
            playbackLinks.delete(playbackLinks.keys().next().value);
        const pending = (async () => {
            const info = await cl.getFileInfo(row.remote_path, AbortSignal.timeout(4000));
            if (info.size != null && row.size != null && info.size !== row.size)
                return null;
            const filename = node_path_1.default.basename(row.remote_path);
            if (info?.rawUrl)
                return { url: info.rawUrl, filename, quality: row.quality || song?.quality || 'unknown' };
            const base = normalizeTrailingSlash(cfg.externalUrl || cfg.endpoint || '');
            if (!base)
                return null;
            const p = row.remote_path.replace(/^\/+/, '');
            return { url: `${base}/d/${p.split('/').map((s) => encodeURIComponent(s)).join('/')}`, filename, quality: row.quality || song?.quality || 'unknown' };
        })().catch(() => null);
        playbackLinks.set(key, { until: Date.now() + 30000, pending });
        return await waitPlaybackLink(pending, signal);
    }
    catch {
        return null;
    }
}
async function resolveOpenlistCacheDirectUrl(user, folder, baseName) {
    return (await resolveOpenlistCacheEntry(user, folder, baseName))?.url || null;
}
async function uploadAttachment(att, cl) {
    if (!await connectionReady(cl)) {
        (0, openlistBackupDb_1.setAttachmentStatus)(att.id, 'pending');
        return;
    }
    if (!folderEnabled(att.user, att.folder_type))
        return;
    try {
        (0, openlistBackupDb_1.setAttachmentStatus)(att.id, 'uploading');
        if (att.local_path && node_fs_1.default.existsSync(att.local_path)) {
            await cl.mkdir(node_path_1.default.posix.dirname(att.remote_path));
            const hash = hashFile(att.local_path);
            const info = await cl.upload(att.local_path, att.remote_path);
            (0, openlistBackupDb_1.setAttachmentStatus)(att.id, 'completed', { size: info.size, localHash: hash });
        }
        const v = await cl.getFileInfo(att.remote_path);
        if (v && v.size != null)
            (0, openlistBackupDb_1.setAttachmentStatus)(att.id, 'verified', { size: v.size });
    }
    catch (e) {
        if (await pauseConnection(e, cl)) {
            (0, openlistBackupDb_1.setAttachmentStatus)(att.id, 'pending');
            return;
        }
        (0, openlistBackupDb_1.setAttachmentStatus)(att.id, 'failed', { error: String(e?.message || e) });
    }
}
// ---------- 并发上传队列 ----------
// 播放整张歌单会瞬间触发数十个上传，直接并发会把 OpenList（云盘挂载）打挂导致大量 hang。
// 这里限制同时进行的上传数量，失败/完成后自动推进下一个；并用 enqueuedIds 防止重复入队。
const MAX_CONCURRENT_UPLOADS = 2;
const uploadQueue = [];
const enqueuedIds = new Set();
let activeUploads = 0;
function enqueueUpload(row, cl, mode) {
    const key = `f:${row.id}`;
    if (enqueuedIds.has(key))
        return;
    enqueuedIds.add(key);
    uploadQueue.push({ kind: 'file', id: row.id, row, cl, mode });
    pumpUploads();
}
function enqueueAttachment(att, cl) {
    const key = `a:${att.id}`;
    if (enqueuedIds.has(key))
        return;
    enqueuedIds.add(key);
    uploadQueue.push({ kind: 'att', id: att.id, row: att, cl });
    pumpUploads();
}
function pumpUploads() {
    if ((0, backupPolicy_1.isCloudRestoreRunning)())
        return;
    while (activeUploads < MAX_CONCURRENT_UPLOADS && uploadQueue.length) {
        const job = uploadQueue.shift();
        const releaseBackup = (0, backupPolicy_1.beginCloudBackup)();
        activeUploads++;
        void (async () => {
            try {
                if (job.kind === 'file')
                    await uploadOne(job.row, job.cl, job.mode);
                else
                    await uploadAttachment(job.row, job.cl);
            }
            catch {
                /* uploadOne/uploadAttachment 内部已记录状态 */
            }
            finally {
                enqueuedIds.delete(job.kind === 'file' ? `f:${job.id}` : `a:${job.id}`);
                activeUploads--;
                releaseBackup();
                pumpUploads();
            }
        })();
    }
}
/** 上传音频时，扫描其所在目录的图片/歌词等非音频文件，作为该媒体文件的附件一并上传 */
function queueAttachmentsForFile(user, folderType, audioLocalPath, parentRow, dir, cl, cfg) {
    if (!cfg.includeNonAudio)
        return;
    const audioDir = node_path_1.default.dirname(audioLocalPath);
    let entries;
    try {
        entries = node_fs_1.default.readdirSync(audioDir, { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const e of entries) {
        if (!e.isFile())
            continue;
        const ext = (node_path_1.default.extname(e.name).split('.').pop() || '').toLowerCase();
        if (!NON_AUDIO_EXT.includes(ext))
            continue;
        const audioStem = node_path_1.default.basename(audioLocalPath, node_path_1.default.extname(audioLocalPath)).toLowerCase();
        const stem = node_path_1.default.basename(e.name, node_path_1.default.extname(e.name)).toLowerCase();
        // 同名歌词/封面属于该音频；只有明确约定的目录封面才允许共享。
        if (stem !== audioStem && !(['cover', 'folder', 'front'].includes(stem) && categoryOf(ext) === 'image'))
            continue;
        if (e.name === node_path_1.default.basename(audioLocalPath))
            continue;
        const full = node_path_1.default.join(audioDir, e.name);
        const rel = node_path_1.default.relative(dir, full).replace(/\\/g, '/');
        const remotePath = cl.resolveRemotePath(`${user}/${folderType}/${rel}`);
        const existing = (0, openlistBackupDb_1.getAttachmentByLocalPath)(user, folderType, full);
        if (existing && ['uploading', 'completed', 'verified'].includes(existing.status) && !existing.deleted_at && existing.size === node_fs_1.default.statSync(full).size) {
            (0, openlistBackupDb_1.linkAttachment)(parentRow.id, existing.id);
            continue;
        }
        const att = (0, openlistBackupDb_1.upsertAttachment)({
            backupFileId: parentRow.id,
            user,
            folderType,
            localPath: full,
            remotePath,
            category: categoryOf(ext),
        });
        enqueueAttachment(att, cl);
    }
}
// ---------- 落盘钩子（事件驱动上传）----------
/**
 * 由 fileCache 在音频文件写入并登记索引后调用。
 * 仅对包含「本地->远端」上传语义的模式（upload-delete/upload/sync）生效；download 模式不回推本地文件。
 */
function onFileCached(user, folderType, localPath, meta = {}) {
    const cfg = getConfig();
    if (!cfg.enable)
        return;
    if (global.lx.config['backup.openlist.types'] !== undefined && folderType === 'music')
        return;
    if (!folderEnabled(user, folderType, cfg))
        return;
    // 来自 OpenList 回写的文件（独立字段 origin='openlist'）禁止再次回推，杜绝回写环路
    if (meta.origin === 'openlist')
        return;
    const entry = cfg.userBackups.find((u) => u.user === user && u.enabled);
    if (!entry)
        return;
    const dir = resolveUserDir(entry, folderType, cfg);
    if (!dir || !isSubPath(localPath, dir))
        return;
    const mode = effectiveMode(entry, cfg);
    if (mode === 'download')
        return;
    const cl = getClient();
    if (!cl)
        return;
    (0, openlistBackupDb_1.ensureBackupTables)();
    const relative = node_path_1.default.relative(dir, localPath).replace(/\\/g, '/');
    const remotePath = cl.resolveRemotePath(`${user}/${folderType}/${relative}`);
    const existing = (0, openlistBackupDb_1.getBackupByLocalPath)(user, folderType, localPath);
    if (existing && !existing.deleted_at && (['uploading', 'completed'].includes(existing.status) || (existing.status === 'verified' && !localChanged(existing)))) {
        return;
    }
    const item = (0, fileCache_1.getIndexItemByFilename)(node_path_1.default.basename(localPath), user);
    const row = (0, openlistBackupDb_1.upsertBackupFile)({
        user,
        folderType,
        localPath,
        remotePath,
        source: meta.source || null,
        songmid: meta.songmid || null,
        quality: meta.quality || null,
        mode,
        status: 'pending',
        direction: 'upload',
        cacheMetadata: item ? JSON.stringify(item) : existing?.cache_metadata,
    });
    void enqueueUpload(row, cl, mode);
    if (cfg.includeNonAudio) {
        queueAttachmentsForFile(user, folderType, localPath, row, dir, cl, cfg);
    }
    lazyStartScheduler();
}
/**
 * 保存配置、某用户模式变为 upload-delete 时，对本地 cache/music 存量文件触发一次性迁移：
 * 统一经过上传与内容校验流程，不能凭旧的 verified/completed 状态直接删除本地。
 * 仅 cache/music 生效；system/data/list 受 PROTECTED_LOCAL_TYPES 保护，永不删本地。
 */
async function triggerBackfillUploadDelete(user) {
    const cfg = getConfig();
    if (!cfg.enable)
        return;
    const entry = cfg.userBackups.find(u => u.user === user && u.enabled);
    if (!entry || effectiveMode(entry, cfg) !== 'upload-delete' || (0, backupPolicy_1.isCloudRestoreRunning)())
        return;
    const cl = getClient();
    if (!cl)
        return;
    (0, openlistBackupDb_1.ensureBackupTables)();
    const folders = ['cache', 'music'];
    for (const folderType of folders) {
        if (folderType === 'music' && global.lx.config['backup.openlist.types'] !== undefined)
            continue;
        if (!folderEnabled(user, folderType, cfg))
            continue;
        const dir = resolveUserDir(entry, folderType, cfg);
        if (!dir || !node_fs_1.default.existsSync(dir))
            continue;
        const locals = walkLocal(dir, folderType);
        for (const localPath of locals) {
            const existing = (0, openlistBackupDb_1.getBackupByLocalPath)(user, folderType, localPath);
            if (existing && enqueuedIds.has(`f:${existing.id}`))
                continue;
            const relative = node_path_1.default.relative(dir, localPath).replace(/\\/g, '/');
            const remotePath = cl.resolveRemotePath(`${user}/${folderType}/${relative}`);
            const item = (0, fileCache_1.getIndexItemByFilename)(node_path_1.default.basename(localPath), user);
            const row = (0, openlistBackupDb_1.upsertBackupFile)({
                user,
                folderType,
                localPath,
                remotePath,
                source: existing?.source || null,
                songmid: existing?.songmid || null,
                quality: existing?.quality || null,
                mode: 'upload-delete',
                status: 'pending',
                direction: 'upload',
                cacheMetadata: item ? JSON.stringify(item) : existing?.cache_metadata,
            });
            void enqueueUpload(row, cl, 'upload-delete');
            if (cfg.includeNonAudio)
                queueAttachmentsForFile(user, folderType, localPath, row, dir, cl, cfg);
        }
    }
    lazyStartScheduler();
}
/**
 * 订阅通用「文件落盘」事件（由 fileCache 在音频写入后发出，事件本身与 openlist 无关），
 * 落盘即排程一次防抖全量同步。这样 fileCache 不直接依赖 openlist 实现，仅发中性事件。
 */
function registerFileCacheSyncHook() {
    const lx = globalThis.lx;
    if (!lx || lx.openlistCacheHooksRegistered)
        return;
    lx.openlistCacheHooksRegistered = true;
    (lx.fileCachedListeners ??= []).push((info) => {
        const selectedData = lx.config?.['backup.openlist.types'] !== undefined;
        // 播放缓存落盘已经由专用上传钩子处理，不要每播放一首歌就全盘扫描数据备份。
        if (!selectedData || info.dir && isSubPath(node_path_1.default.resolve(info.dir), node_path_1.default.resolve(lx.dataPath, 'music')))
            lx.scheduleOpenlistSync?.();
    });
    (lx.fileCachedUploadListeners ??= []).push((info) => {
        onFileCached(info.user, info.folderType, info.localPath, info.meta);
    });
    // 以下为 fileCache 反向调用的统一出口，避免 fileCache 直接 import openlist 模块
    lx.cacheRestoreResolver = (user, folderType, dir, baseName, quality, signal) => tryRestoreFromOpenlist(user, folderType, dir, baseName, quality, signal);
    lx.softDeleteLocalFileByPath = (localPath) => { if (getConfig().enable)
        (0, openlistBackupDb_1.softDeleteLocalFileByPath)(localPath); };
    lx.getActiveBackupLocalPaths = () => {
        const cfg = getConfig();
        if (!cfg.enable)
            return new Set();
        const paths = (0, openlistBackupDb_1.getActiveBackupLocalPaths)(MAX_AUTO_RETRIES);
        return new Set((0, openlistBackupDb_1.listAllBackups)().filter(row => rowEnabled(row, cfg) && paths.has(row.local_path)).map(row => row.local_path));
    };
}
// ---------- 验证轮询（确认网盘已落库，并按模式决定删本地/补缓存）----------
async function verifyPending() {
    if (verifyRunning || syncJob || manualTransfers || (0, backupPolicy_1.isCloudRestoreRunning)())
        return;
    const releaseBackup = (0, backupPolicy_1.beginCloudBackup)();
    verifyRunning = true;
    try {
        const cl = getClient();
        if (!cl)
            return;
        const cfg = getConfig();
        const health = getOpenlistConnection();
        if (health.nextProbeAt > Date.now())
            return;
        if ((await probeOpenlistConnection()).state !== 'online')
            return;
        const rows = [...(0, openlistBackupDb_1.listBackupByStatus)('completed'), ...(0, openlistBackupDb_1.listBackupByStatus)('verified')];
        for (const row of rows) {
            if (!rowEnabled(row, cfg) || enqueuedIds.has(`f:${row.id}`))
                continue;
            try {
                const info = await cl.getFileInfo(row.remote_path);
                observeRemote(row, info);
                if (row.status === 'verified' && !(effectiveModeFromRow(row, cfg) === 'upload-delete' && node_fs_1.default.existsSync(row.local_path))) {
                    // 保留同步基线；远端变化应由同步引擎处理，不能在此覆盖基线。
                    const valid = info.size === row.size;
                    if (!valid)
                        (0, openlistBackupDb_1.setBackupStatus)(row.id, 'failed', { error: '远端内容校验失败，等待重新上传', retryCount: (row.retry_count || 0) + 1 });
                    else if (row.error)
                        (0, openlistBackupDb_1.setBackupStatus)(row.id, 'verified', { error: null });
                    continue;
                }
                if (info && info.size != null) {
                    // 仅当远端大小与本地文件一致时才确认上传成功，避免仅凭路径存在误判
                    let sizeMatch = row.size != null && row.size === info.size;
                    if (row.local_path && node_fs_1.default.existsSync(row.local_path)) {
                        try {
                            sizeMatch = sizeMatch && !!row.local_hash && hashFile(row.local_path) === row.local_hash;
                        }
                        catch {
                            sizeMatch = false;
                        }
                    }
                    if (!sizeMatch) {
                        (0, openlistBackupDb_1.setBackupStatus)(row.id, 'failed', { error: '上传校验不一致，保留本地文件并重新上传', retryCount: (row.retry_count || 0) + 1 });
                        continue;
                    }
                    const mode = effectiveModeFromRow(row, cfg);
                    if (mode === 'upload-delete' && !PROTECTED_LOCAL_TYPES.has(row.folder_type) && node_fs_1.default.existsSync(row.local_path)) {
                        if (!row.local_hash || !await cl.verifyFile(row.remote_path, row.local_hash) || (node_fs_1.default.existsSync(row.local_path) && hashFile(row.local_path) !== row.local_hash)) {
                            (0, openlistBackupDb_1.setBackupStatus)(row.id, 'failed', { error: '远端内容校验失败，保留本地文件', retryCount: (row.retry_count || 0) + 1 });
                            continue;
                        }
                    }
                    if (!rowEnabled(row) || (0, openlistBackupDb_1.getBackupById)(row.id)?.deleted_at)
                        continue;
                    (0, openlistBackupDb_1.setBackupStatus)(row.id, 'verified', { size: info.size, remotePath: row.remote_path, remoteMtime: parseMod(info.modified), error: null, retryCount: 0 });
                    if (mode === 'upload-delete' && !PROTECTED_LOCAL_TYPES.has(row.folder_type) && row.local_path && node_fs_1.default.existsSync(row.local_path)) {
                        try {
                            node_fs_1.default.unlinkSync(row.local_path);
                            removeLocalCache(row);
                            (0, openlistBackupDb_1.softDeleteLocalFile)(row.user, row.local_path);
                            // 附件在下方独立校验实际内容后清理。
                        }
                        catch { /* ignore */ }
                    }
                }
            }
            catch (e) {
                if (!(e instanceof openlistClient_1.OpenListNotFoundError) && (await probeOpenlistConnection()).state !== 'online')
                    return;
                observeRemote(row, undefined, e);
                const missingDataBackup = row.folder_type === 'data' && e instanceof openlistClient_1.OpenListNotFoundError && node_fs_1.default.existsSync(row.local_path);
                (0, openlistBackupDb_1.setBackupStatus)(row.id, missingDataBackup ? 'failed' : row.status, { error: String(e?.message || e) });
            }
        }
        // 失败自动重投（限次，超过 MAX_AUTO_RETRIES 后保持 failed，由用户手动重试）
        for (let row of (0, openlistBackupDb_1.listBackupByStatus)('failed')) {
            if (!rowEnabled(row, cfg))
                continue;
            row = currentUploadRow(row, cl);
            if ((row.retry_count || 0) >= MAX_AUTO_RETRIES)
                continue;
            const mode = effectiveModeFromRow(row, cfg);
            try {
                if (row.direction === 'download' || mode === 'download') {
                    if (row.local_path)
                        await downloadOne(row, cl, mode);
                }
                else {
                    // 不再以「本地文件存在」为门禁：本地缺失时 uploadOne 会尝试按源重拉（缓存被清理/容器重建丢失的自愈）
                    enqueueUpload(row, cl, mode);
                }
            }
            catch { /* ignore */ }
        }
        // 无活动队列项的 uploading 是进程中断留下的孤儿，立即恢复，不能用轮询刷新的时间判断。
        const STALE_MS = 10 * 60 * 1000;
        const now = Date.now();
        for (const row of (0, openlistBackupDb_1.listBackupByStatus)('pending')) {
            if (!rowEnabled(row, cfg))
                continue;
            if (row.direction === 'download')
                await downloadOne(row, cl, effectiveModeFromRow(row, cfg));
            else
                enqueueUpload(row, cl, effectiveModeFromRow(row, cfg));
        }
        for (const row of (0, openlistBackupDb_1.listBackupByStatus)('uploading')) {
            if (!rowEnabled(row, cfg) || enqueuedIds.has(`f:${row.id}`))
                continue;
            if (row.direction === 'download')
                await downloadOne(row, cl, effectiveModeFromRow(row, cfg));
            else
                enqueueUpload(row, cl, effectiveModeFromRow(row, cfg));
        }
        for (const att of (0, openlistBackupDb_1.listAttachmentsByStatus)('pending'))
            if (folderEnabled(att.user, att.folder_type, cfg))
                enqueueAttachment(att, cl);
        for (const att of (0, openlistBackupDb_1.listAttachmentsByStatus)('uploading')) {
            if (!folderEnabled(att.user, att.folder_type, cfg))
                continue;
            if (now - (att.updated_at || 0) > STALE_MS)
                enqueueAttachment(att, cl);
        }
        // 附件二次校验
        for (const att of (0, openlistBackupDb_1.listAttachmentsToVerify)()) {
            if (!folderEnabled(att.user, att.folder_type) || enqueuedIds.has(`a:${att.id}`))
                continue;
            try {
                const info = await cl.getFileInfo(att.remote_path);
                if (info && info.size != null && info.size === att.size)
                    (0, openlistBackupDb_1.setAttachmentStatus)(att.id, 'verified', { size: info.size, error: null });
            }
            catch { /* ignore */ }
        }
        // 附件往往晚于音频完成上传，不能只在音频第一次 verified 时清理。
        for (const row of (0, openlistBackupDb_1.listBackupByStatus)('verified')) {
            if (!rowEnabled(row, cfg) || effectiveModeFromRow(row, cfg) !== 'upload-delete' || node_fs_1.default.existsSync(row.local_path))
                continue;
            for (const att of (0, openlistBackupDb_1.listAttachments)(row.id)) {
                if (att.status !== 'verified' || !att.local_path || !node_fs_1.default.existsSync(att.local_path) || (0, openlistBackupDb_1.countLocalPathRefs)(att.local_path, row.id, att.id) > 0)
                    continue;
                const hash = hashFile(att.local_path);
                if (await cl.verifyFile(att.remote_path, hash) && node_fs_1.default.existsSync(att.local_path) && hashFile(att.local_path) === hash) {
                    node_fs_1.default.unlinkSync(att.local_path);
                    (0, openlistBackupDb_1.softDeleteLocalFile)(row.user, att.local_path);
                }
            }
        }
    }
    catch (e) {
        console.warn('[openlist-backup] 验证轮询出错:', e);
    }
    finally {
        verifyRunning = false;
        releaseBackup();
    }
}
function lazyStartScheduler() {
    startVerifyScheduler();
}
let connectionTimer = null;
let nextScheduledSync = 0;
let nextScheduledCheck = 0;
let lastSyncResult = null;
function getOpenlistRuntimeStatus() {
    const scheduled = getConfig().enable && !(0, backupPolicy_1.isCloudRestoreRunning)();
    const rows = listBackups();
    const counts = { pending: 0, uploading: 0, completed: 0, failed: 0 };
    for (const row of rows) {
        const status = row.status === 'verified' ? 'completed' : row.status;
        if (status in counts)
            counts[status]++;
    }
    return { running: !!syncJob || !!activeUploads || !!manualTransfers, checking: verifyRunning,
        nextSyncAt: scheduled && syncTimer ? nextScheduledSync : 0,
        nextCheckAt: scheduled && verifyTimer ? nextScheduledCheck : 0,
        counts, lastRun: lastSyncResult,
        lastRecordAt: rows.reduce((max, row) => Math.max(max, Number(row.updated_at) || 0), 0),
        lastError: rows.find(row => row.status === 'failed')?.error || null };
}
function startVerifyScheduler() {
    const cfg = getConfig();
    const signature = JSON.stringify([cfg.enable, cfg.verifyInterval, cfg.syncInterval]);
    if (signature === schedulerSignature)
        return;
    stopVerifyScheduler();
    schedulerSignature = signature;
    if (!cfg.enable)
        return;
    const delay = (minutes, fallback) => Number.isFinite(minutes) && minutes > 0 ? Math.min(2147483647, Math.max(60000, minutes * 60000)) : fallback * 60000;
    const checkDelay = delay(cfg.verifyInterval, 5), syncDelay = delay(cfg.syncInterval, 60);
    nextScheduledCheck = Date.now() + checkDelay;
    nextScheduledSync = Date.now() + syncDelay;
    verifyTimer = setInterval(() => { nextScheduledCheck = Date.now() + checkDelay; void verifyPending(); }, checkDelay);
    syncTimer = setInterval(() => { nextScheduledSync = Date.now() + syncDelay; void runSyncNow().catch(e => console.warn('[OpenList] 定时同步失败:', e)); }, syncDelay);
    verifyTimer.unref();
    syncTimer.unref();
    connectionTimer = setInterval(() => {
        const status = getOpenlistConnection();
        if (status.nextProbeAt && Date.now() >= status.nextProbeAt)
            void probeOpenlistConnection().then(result => {
                if (result.state === 'online')
                    void verifyPending();
            }).catch(error => console.warn('[OpenList] 连接探测失败:', error));
    }, 10000);
    connectionTimer.unref();
    void verifyPending();
}
function stopVerifyScheduler() {
    if (connectionTimer)
        clearInterval(connectionTimer);
    connectionTimer = null;
    nextScheduledCheck = 0;
    nextScheduledSync = 0;
    if (verifyTimer) {
        clearInterval(verifyTimer);
        verifyTimer = null;
    }
    if (syncTimer)
        clearInterval(syncTimer);
    syncTimer = null;
    schedulerSignature = '';
}
// ---------- 手动同步引擎（download / sync / upload 全量）----------
function walkLocal(dir, folderType, out = []) {
    let entries;
    try {
        entries = node_fs_1.default.readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return out;
    }
    for (const e of entries) {
        const p = node_path_1.default.join(dir, e.name);
        if (e.isDirectory())
            walkLocal(p, folderType, out);
        else if (e.isFile() && (folderType === 'list' ? e.name === 'snapshotInfo.json' || e.name.startsWith('snapshot_') : isAudio(e.name)))
            out.push(p);
    }
    return out;
}
function walkLocalAll(dir, map = new Map(), root = dir) {
    if (!node_fs_1.default.existsSync(dir))
        return map;
    for (const e of node_fs_1.default.readdirSync(dir, { withFileTypes: true })) {
        const p = node_path_1.default.join(dir, e.name);
        if (e.isDirectory())
            walkLocalAll(p, map, root);
        else if (e.isFile())
            map.set(node_path_1.default.relative(root, p).replace(/\\/g, '/'), p);
    }
    return map;
}
function localChanged(row) {
    if (!node_fs_1.default.existsSync(row.local_path))
        return false;
    const st = node_fs_1.default.statSync(row.local_path);
    if (!row.local_hash)
        return row.size !== st.size || row.local_mtime == null || st.mtimeMs !== row.local_mtime;
    const changed = hashFile(row.local_path) !== row.local_hash;
    const after = node_fs_1.default.statSync(row.local_path);
    if (after.size !== st.size || after.mtimeMs !== st.mtimeMs)
        return true;
    // 后台已确认内容相同，更新观察基线，避免仅 touch 后永久显示待上传。
    if (!changed && row.id && (row.size !== st.size || row.local_mtime !== st.mtimeMs)) {
        (0, openlistBackupDb_1.setBackupStatus)(row.id, row.status, { size: st.size, localMtime: st.mtimeMs });
    }
    return changed;
}
async function downloadDirection(entry, cl, cfg, folderType, summary) {
    const dir = resolveUserDir(entry, folderType, cfg);
    if (!dir)
        return;
    const remoteBase = cl.resolveRemotePath(entry.user + '/' + folderType);
    let remoteFiles;
    try {
        remoteFiles = await cl.listFilesRecursive(remoteBase);
    }
    catch (e) {
        if (e instanceof openlistClient_1.OpenListNotFoundError)
            return;
        throw e;
    }
    const localMap = walkLocalAll(dir);
    const mode = effectiveMode(entry, cfg);
    const recovery = await (0, openlistRecoveryManifest_1.readRecoveryManifest)(cl);
    for (const rf of remoteFiles) {
        if (rf.isDir)
            continue;
        if (!rf.path.startsWith(remoteBase + '/'))
            throw new Error('远端文件不在配置的同步目录内');
        const rel = rf.path.slice(remoteBase.length + 1);
        const target = node_path_1.default.resolve(dir, rel);
        if (!isSubPath(target, node_path_1.default.resolve(dir)) || target === node_path_1.default.resolve(dir))
            throw new Error('远端路径超出同步目录');
        // 不跟随本地目录联接，避免写入同步目录之外。
        let parent = target;
        while (parent !== node_path_1.default.resolve(dir)) {
            if (node_fs_1.default.existsSync(parent) && node_fs_1.default.lstatSync(parent).isSymbolicLink())
                throw new Error('同步目标包含符号链接');
            parent = node_path_1.default.dirname(parent);
        }
        const isAud = isAudio(rel);
        const isListFile = folderType === 'list' && rel.endsWith('.json');
        if (!isAud && !isListFile)
            continue; // 附件由所属音频负责恢复
        const existing = (0, openlistBackupDb_1.getBackupByLocalPath)(entry.user, folderType, target);
        const metadata = recovery?.cache.find(item => item.user === entry.user && item.folder === folderType && item.relative === rel);
        if (existing?.deleted_at || existing?.status === 'deleted' || enqueuedIds.has('f:' + existing?.id))
            continue;
        if (localMap.has(rel)) {
            const rm = parseMod(rf.modified);
            const remoteChanged = existing ? rf.size !== existing.size || (rm != null && existing.remote_mtime != null && rm !== existing.remote_mtime) : true;
            if (!remoteChanged)
                continue;
            // 双侧均改动时较新者优先；时间不明确时保留本地，避免覆盖用户修改。
            if (mode === 'sync' && (!existing || localChanged(existing))) {
                if (rm == null || rm <= node_fs_1.default.statSync(target).mtimeMs)
                    continue;
            }
        }
        const row = (0, openlistBackupDb_1.upsertBackupFile)({
            user: entry.user, folderType, localPath: target, remotePath: rf.path, mode,
            size: existing?.size, source: metadata?.source || existing?.source, songmid: metadata?.songmid || existing?.songmid,
            quality: metadata?.quality || existing?.quality, cacheMetadata: metadata?.metadata || existing?.cache_metadata,
            direction: 'download', status: 'pending',
        });
        if (metadata)
            for (const att of metadata.attachments) {
                const local = node_path_1.default.resolve(dir, att.relative);
                if (!isSubPath(local, node_path_1.default.resolve(dir)))
                    throw new Error('缓存附件路径越界');
                (0, openlistBackupDb_1.upsertAttachment)({ backupFileId: row.id, user: entry.user, folderType, localPath: local, remotePath: remoteBase + '/' + att.relative, category: att.category, size: att.size, status: 'pending' });
            }
        if (await downloadOne(row, cl, mode, metadata))
            summary.downloaded++;
        else
            summary.errors.push(entry.user + '/' + rel + ': 下载失败');
    }
}
async function uploadDirection(entry, cl, cfg, folderType, summary) {
    const dir = resolveUserDir(entry, folderType, cfg);
    if (!dir)
        return;
    // list 是歌单/不喜欢快照，属受保护类型：upload-delete 对其不生效，入库模式固定为 upload
    const mode = folderType === 'list' ? 'upload' : effectiveMode(entry, cfg);
    for (const lp of walkLocal(dir, folderType)) {
        const rel = node_path_1.default.relative(dir, lp).replace(/\\/g, '/');
        const remotePath = cl.resolveRemotePath(entry.user + '/' + folderType + '/' + rel);
        const existing = (0, openlistBackupDb_1.getBackupByLocalPath)(entry.user, folderType, lp);
        if ((existing?.deleted_at || existing?.status === 'deleted') && !localChanged(existing))
            continue;
        if (existing && enqueuedIds.has('f:' + existing.id))
            continue;
        if (existing?.status === 'completed' && existing.remote_path === remotePath && !localChanged(existing) && await remoteMatchesBackup(cl, existing, remotePath))
            continue;
        if (existing?.status === 'failed' && existing.retry_count >= MAX_AUTO_RETRIES && existing.remote_path === remotePath)
            continue;
        const unchanged = existing?.status === 'verified' && !localChanged(existing) && existing.remote_path === remotePath && await remoteMatchesBackup(cl, existing, remotePath);
        const item = (0, fileCache_1.getIndexItemByFilename)(node_path_1.default.basename(lp), entry.user);
        let row = existing;
        if (!unchanged) {
            row = (0, openlistBackupDb_1.upsertBackupFile)({
                user: entry.user, folderType, localPath: lp, remotePath, mode, direction: 'upload', status: 'pending',
                source: item?.source || existing?.source, quality: item?.quality || existing?.quality,
                songmid: item?.id || item?.songmid || existing?.songmid,
                cacheMetadata: item ? JSON.stringify(item) : existing?.cache_metadata,
            });
            enqueueUpload(row, cl, mode);
            summary.uploaded++;
        }
        if (row && cfg.includeNonAudio && folderType !== 'list')
            queueAttachmentsForFile(entry.user, folderType, lp, row, dir, cl, cfg);
    }
}
async function preserveDeletedBackup(row, cl, remoteExists) {
    const root = node_path_1.default.resolve(global.lx.dataPath, 'backups', 'openlist-recycle');
    const dir = node_path_1.default.resolve(root, node_crypto_1.default.randomUUID());
    if (!isSubPath(dir, root) || dir === root)
        throw new Error('回收目录无效，已取消删除');
    node_fs_1.default.mkdirSync(dir, { recursive: true });
    node_fs_1.default.writeFileSync(node_path_1.default.join(dir, 'manifest.json'), JSON.stringify({ at: Date.now(), source: metadataSource(), row, attachments: (0, openlistBackupDb_1.listAttachments)(row.id) }), { mode: 0o600 });
    if (node_fs_1.default.existsSync(row.local_path)) {
        node_fs_1.default.copyFileSync(row.local_path, node_path_1.default.join(dir, 'file'));
        if (row.local_hash && hashFile(node_path_1.default.join(dir, 'file')) !== row.local_hash)
            throw new Error('保存回收副本时发现本地文件变化，已取消删除');
    }
    else if (remoteExists)
        await cl.download(row.remote_path, node_path_1.default.join(dir, 'file'), undefined, undefined, row.local_hash || undefined);
    for (const att of (0, openlistBackupDb_1.listAttachments)(row.id)) {
        if (att.local_path && node_fs_1.default.existsSync(att.local_path))
            node_fs_1.default.copyFileSync(att.local_path, node_path_1.default.join(dir, 'attachment-' + att.id));
        else if (att.remote_path)
            await cl.download(att.remote_path, node_path_1.default.join(dir, 'attachment-' + att.id));
    }
}
async function deletionDetection(entry, cl, cfg, folderType, summary) {
    const rows = (0, openlistBackupDb_1.listBackupsByUserFolder)(entry.user, folderType);
    const observations = new Map();
    let deletions = 0;
    for (const row of rows) {
        if (!['verified', 'completed'].includes(row.status) || enqueuedIds.has('f:' + row.id))
            continue;
        let info = null;
        try {
            info = await cl.getFileInfo(row.remote_path);
        }
        catch (error) {
            if (!(error instanceof openlistClient_1.OpenListNotFoundError))
                throw error;
        }
        observations.set(row.id, info);
        if ((!info && node_fs_1.default.existsSync(row.local_path) && !localChanged(row)) ||
            (info && !node_fs_1.default.existsSync(row.local_path) && folderType !== 'cache' && (0, openlistBackupDb_1.getLocalFile)(row.user, row.local_path) && row.local_hash))
            deletions++;
    }
    if (deletions > 20)
        throw new Error('检测到超过 20 项删除，已暂停本目录同步；请核对本地目录和云端挂载后再处理');
    for (const row of rows) {
        if (!['verified', 'completed'].includes(row.status) || enqueuedIds.has('f:' + row.id))
            continue;
        if ((0, openlistBackupDb_1.listAttachments)(row.id).some(a => enqueuedIds.has(`a:${a.id}`)))
            continue;
        const localExists = node_fs_1.default.existsSync(row.local_path);
        const info = observations.get(row.id) || null;
        if (!localExists && info) {
            // cache 是可淘汰的副本，缺失不代表用户希望删除云端。
            // 显式清理登记也保留远端；只有音乐/快照的已同步文件缺失才传播删除。
            const registered = (0, openlistBackupDb_1.getLocalFile)(row.user, row.local_path);
            if (folderType === 'cache' || !registered || !row.local_hash)
                continue;
            const rm = parseMod(info.modified);
            if (info.size !== row.size || (rm != null && row.remote_mtime != null && rm !== row.remote_mtime))
                continue;
            await preserveDeletedBackup(row, cl, true);
            const latest = await cl.getFileInfo(row.remote_path);
            if (latest.size !== info.size || latest.modified !== info.modified || node_fs_1.default.existsSync(row.local_path))
                continue;
            await cl.remove(row.remote_path);
        }
        else if (!info && localExists) {
            // 本地有尚未同步的新修改时保留它，让上传方向重建远端。
            if (localChanged(row))
                continue;
            await preserveDeletedBackup(row, cl, false);
            if (localChanged(row))
                continue;
            node_fs_1.default.unlinkSync(row.local_path);
        }
        else if (info || localExists)
            continue;
        (0, openlistBackupDb_1.softDeleteLocalFile)(row.user, row.local_path);
        removeLocalCache(row);
        // 级联附件并留下墓碑，防止本轮扫描立即把删除操作反向补回。
        const deleted = await deleteOpenlistBackups([row.id], true);
        summary.errors.push(...deleted.remoteFailed);
        summary.deleted++;
    }
}
/** 把本服务的 config.js 上传到 OpenList（路径 <root>/_system/config.js），作为云端灾备；仅当全局开关开启时由 runSyncNow 调用 */
async function backupSystemConfigFile(cl, _cfg, summary) {
    const lx = globalThis.lx;
    const configPath = lx?.configPath || process.env.CONFIG_PATH || node_path_1.default.join(lx?.dataPath || '.', 'config.js');
    if (!configPath || !node_fs_1.default.existsSync(configPath))
        return;
    const remotePath = cl.resolveRemotePath('_system/config.js');
    await cl.mkdir(node_path_1.default.posix.dirname(remotePath));
    const info = await cl.upload(configPath, remotePath);
    (0, openlistBackupDb_1.upsertBackupFile)({
        user: '_system',
        folderType: 'system',
        localPath: configPath,
        remotePath,
        mode: 'upload',
        status: 'verified',
        size: info?.size ?? null,
    });
    summary.uploaded++;
}
/**
 * 额外保留带时间戳的系统配置「时间点副本」，用于回溯历史配置。
 * - 主镜像（_data/config.js 或 _system/config.js）文件名保持不变，恢复逻辑只扫 _data，
 *   因此历史副本放在独立的 _system/config-history/ 下，不参与恢复、也不会被 backupType 识别。
 * - 文件名含内容指纹（md5 前 8 位）：配置未变化时不会重复产生副本。
 * - 仅当系统配置确实被云端备份时才触发（统一模型的 system 类型 / 旧模型 backupSystemConfig），
 *   并按 configBackup.retentionDays 清理过期的历史副本。
 */
async function backupSystemConfigHistory(cl, cfg, summary) {
    const lx = globalThis.lx;
    const configPath = lx?.configPath || process.env.CONFIG_PATH || node_path_1.default.join(lx?.dataPath || '.', 'config.js');
    if (!configPath || !node_fs_1.default.existsSync(configPath))
        return;
    const selectedData = lx?.config?.['backup.openlist.types'] !== undefined;
    const shouldBackupSystem = selectedData
        ? (0, backupPolicy_1.getBackupTypes)('openlist', lx?.config).includes('system')
        : cfg.backupSystemConfig;
    if (!shouldBackupSystem)
        return;
    const fingerprint = node_crypto_1.default.createHash('md5').update(node_fs_1.default.readFileSync(configPath)).digest('hex').slice(0, 8);
    const historyDir = cl.resolveRemotePath('_system/config-history');
    await cl.mkdir(historyDir);
    let files = [];
    try {
        files = await cl.listFilesRecursive(historyDir);
    }
    catch (e) {
        if (!(e instanceof openlistClient_1.OpenListNotFoundError))
            throw e;
    }
    const historyNameRe = /^config-\d{4}-\d{2}-\d{2}_\d{6}-[0-9a-f]{8}\.js$/;
    const days = Number(lx?.config?.['configBackup.retentionDays']);
    const cutoff = Date.now() - (Number.isFinite(days) && days > 0 ? days : 7) * 24 * 60 * 60 * 1000;
    for (const f of files) {
        if (f.isDir || !historyNameRe.test(f.name))
            continue;
        const modified = parseMod(f.modified);
        if (modified == null || modified >= cutoff)
            continue;
        await cl.remove(f.path);
    }
    // 进程重启后内存指纹丢失，用远端已有的同名指纹文件兜底去重
    if (files.some(f => !f.isDir && f.name.endsWith(`-${fingerprint}.js`) && historyNameRe.test(f.name) && (parseMod(f.modified) ?? 0) >= cutoff))
        return;
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    await cl.upload(configPath, `${historyDir}/config-${stamp}-${fingerprint}.js`);
    summary.uploaded++;
}
function dataBackupContext() {
    return { dataPath: global.lx.dataPath, configPath: global.lx.configPath, config: global.lx.config };
}
/** 数据备份使用统一的相对目录布局，与播放缓存和旧版按用户同步分开。 */
async function backupSelectedData(cl, summary) {
    const context = dataBackupContext();
    const types = (0, backupPolicy_1.getBackupTypes)('openlist', context.config);
    for (const [relative, local] of (0, backupPolicy_1.scanBackupFiles)(context, types)) {
        const existing = (0, openlistBackupDb_1.getBackupByLocalPath)('_system', 'data', local);
        if ((existing?.deleted_at || existing?.status === 'deleted') && !localChanged(existing))
            continue;
        const remotePath = cl.resolveRemotePath('_data/' + relative);
        if (existing && enqueuedIds.has(`f:${existing.id}`))
            continue;
        if (existing?.status === 'completed' && existing.remote_path === remotePath && !localChanged(existing) && await remoteMatchesBackup(cl, existing, remotePath))
            continue;
        if (existing?.status === 'failed' && existing.retry_count >= MAX_AUTO_RETRIES && existing.remote_path === remotePath)
            continue;
        if (existing?.status === 'verified' && existing.remote_path === remotePath && !localChanged(existing)) {
            try {
                const remote = await cl.getFileInfo(remotePath);
                const modified = parseMod(remote.modified);
                if (remote.size === existing.size && (modified == null || existing.remote_mtime == null || modified === existing.remote_mtime) && await remoteMatchesBackup(cl, existing, remotePath))
                    continue;
            }
            catch (e) {
                if (!(e instanceof openlistClient_1.OpenListNotFoundError)) {
                    summary.errors.push(relative + ': ' + (e?.message || e));
                    continue;
                }
            }
        }
        const row = (0, openlistBackupDb_1.upsertBackupFile)({ user: '_system', folderType: 'data', localPath: local, remotePath, name: relative, mode: 'upload', direction: 'upload', status: 'pending' });
        enqueueUpload(row, cl, 'upload');
        summary.uploaded++;
    }
}
async function restoreOpenlistData(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options))
        throw new Error('恢复参数无效');
    const mode = options.mode ?? 'overwrite';
    if (mode !== 'missing' && mode !== 'overwrite')
        throw new Error('恢复方式无效');
    for (const key of ['preview', 'backupBeforeRestore']) {
        if (options[key] !== undefined && typeof options[key] !== 'boolean')
            throw new Error('恢复开关必须为布尔值');
    }
    if (options.planToken !== undefined && typeof options.planToken !== 'string')
        throw new Error('预览凭据无效');
    if (syncJob || verifyRunning || manualTransfers || activeUploads)
        throw new Error('OpenList 正在同步或校验，请稍后恢复');
    const cl = getClient();
    if (!cl)
        throw new Error('OpenList 未启用或未配置');
    const releaseRestore = (0, backupPolicy_1.beginCloudRestore)();
    manualTransfers++;
    const result = { preview: options.preview === true, mode, restored: 0, scanned: 0, added: 0, overwritten: 0, merged: 0, skipped: 0, taskId: '', backupDir: '', planToken: '', warnings: [], files: [], errors: [] };
    try {
        const context = { ...dataBackupContext(), config: { ...global.lx.config } };
        const types = options.types === undefined ? (0, backupPolicy_1.getBackupTypes)('openlist', context.config) : (0, backupPolicy_1.normalizeBackupTypes)(options.types);
        if (!types.length)
            throw new Error('请至少选择一种恢复内容');
        const localVersion = backupFiles_1.backupFileVersion;
        const base = cl.resolveRemotePath('_data');
        const recovery = await (0, openlistRecoveryManifest_1.readRecoveryManifest)(cl, options.snapshotId);
        if (!recovery)
            result.warnings.push('这是没有 SHA-256 清单的旧备份，无法核对历史内容指纹。建议先重新完成一次备份。');
        const files = recovery
            ? recovery.files.map(f => ({ path: cl.resolveRemotePath(f.object), size: f.size, modified: new Date(recovery.createdAt).toISOString(), isDir: false, relative: f.relative, hash: f.hash }))
            : await cl.listFilesRecursive(base);
        // 先验证完整清单，避免先写一部分后才发现越界路径。
        const selected = files.filter(file => !file.isDir).map(file => {
            if (!recovery && !file.path.startsWith(base + '/'))
                throw new Error('OpenList 备份文件超出数据目录');
            const relative = file.relative || file.path.slice(base.length + 1);
            const type = (0, backupPolicy_1.backupType)(relative);
            if (!type || !types.includes(type))
                return null;
            const local = (0, backupPolicy_1.backupLocalPath)(relative, context);
            const version = localVersion(local);
            const exists = version !== 'missing';
            const action = exists ? (mode === 'missing' ? 'skip' : 'overwrite') : 'add';
            return { file, local, relative, version, action: action };
        }).filter((item) => !!item);
        // config.js 最后恢复，整个操作使用恢复开始时的类型和目标目录。
        selected.sort((a, b) => Number(a.relative === 'config.js') - Number(b.relative === 'config.js') || a.relative.localeCompare(b.relative));
        const transactionFiles = selected.map(item => ({ relative: item.relative, local: item.local, remote: item.file.path, size: item.file.size, hash: item.file.hash, version: item.version, action: item.action }));
        if (mode === 'missing')
            (0, restoreDependencies_1.markRestoreDependencies)(transactionFiles);
        for (const file of transactionFiles)
            selected.find(item => item.relative === file.relative).action = file.action;
        result.files = selected.map(item => ({ path: item.relative, action: item.action }));
        result.scanned = selected.length;
        result.added = selected.filter(item => item.action === 'add').length;
        result.overwritten = selected.filter(item => item.action === 'overwrite').length;
        result.merged = selected.filter(item => item.action === 'merge').length;
        result.skipped = selected.filter(item => item.action === 'skip').length;
        result.planToken = node_crypto_1.default.createHash('sha256').update(JSON.stringify({ endpoint: getConfig().endpoint, base, types, mode, backupBeforeRestore: options.backupBeforeRestore !== false, selected })).digest('hex');
        if (options.preview)
            return result;
        if (options.planToken !== undefined && options.planToken !== result.planToken)
            throw new Error('云端文件、本地文件或恢复设置已变化，请重新预览');
        if (options.backupBeforeRestore !== false && transactionFiles.some(f => ['overwrite', 'merge'].includes(f.action)))
            node_fs_1.default.mkdirSync(global.lx.getConfigBackupDir?.() || node_path_1.default.join(context.dataPath, 'backups'), { recursive: true });
        const transaction = await (0, openlistRestoreTasks_1.executeRestoreTransaction)({
            files: transactionFiles, source: getConfig().endpoint + '|' + base,
            options: { types, mode, backupBeforeRestore: options.backupBeforeRestore !== false, snapshotId: options.snapshotId },
            keepCopies: options.backupBeforeRestore !== false, resumeId: options.resumeTaskId,
            download: (file, target, signal) => cl.download(file.remote, target, signal, undefined, file.hash),
            merge: (file, staged) => (0, restoreDependencies_1.mergeRestoreDependency)(file, staged, transactionFiles),
        });
        Object.assign(result, transaction);
        if (!transaction.errors.length)
            for (const item of selected.filter(item => transactionFiles.find(f => f.relative === item.relative)?.action !== 'skip')) {
                const row = (0, openlistBackupDb_1.upsertBackupFile)({ user: '_system', folderType: 'data', localPath: item.local, remotePath: cl.resolveRemotePath('_data/' + item.relative), name: item.relative, mode: 'upload', status: 'verified', direction: 'upload' });
                (0, openlistBackupDb_1.setBackupStatus)(row.id, 'verified', { size: item.file.size, localMtime: node_fs_1.default.statSync(item.local).mtimeMs, localHash: item.file.hash || hashFile(item.local), remoteMtime: null, error: null });
            }
        return result;
    }
    finally {
        manualTransfers--;
        releaseRestore();
    }
}
/**
 * 手动触发同步（UI 按钮调用）。可选按 user / folder 过滤。
 * 与定时同步串行执行，上传完成后才返回结果。
 */
async function runSyncNow(opts = {}) {
    while (syncJob)
        await syncJob.catch(() => { });
    const releaseBackup = (0, backupPolicy_1.beginCloudBackup)();
    const job = runSyncImpl(opts);
    syncJob = job;
    try {
        const result = await job;
        lastSyncResult = { at: Date.now(), ...result };
        return result;
    }
    catch (error) {
        lastSyncResult = { at: Date.now(), uploaded: 0, downloaded: 0, deleted: 0, errors: [error.message] };
        throw error;
    }
    finally {
        if (syncJob === job)
            syncJob = null;
        releaseBackup();
    }
}
async function runSyncImpl(opts) {
    while (verifyRunning || manualTransfers || activeUploads || uploadQueue.length)
        await sleep(20);
    if ((0, backupPolicy_1.isCloudRestoreRunning)())
        throw new Error('云端恢复正在执行，请稍后备份');
    const cfg = getConfig();
    if (!cfg.enable)
        throw new Error('OpenList 未启用');
    const cl = getClient();
    if (!cl)
        throw new Error('OpenList 客户端不可用');
    const summary = { uploaded: 0, downloaded: 0, deleted: 0, errors: [] };
    // 路径/挂载错误在登记数十个任务之前报告，避免看起来连接正常、上传却全部失败。
    try {
        try {
            await cl.testConnection();
        }
        catch (e) {
            // 挂载下的新备份子目录可由首次备份创建；挂载本身缺失/无权限则直接报告。
            if (!(e instanceof openlistClient_1.OpenListNotFoundError) && !/no such file|object not found/i.test(e?.message || ''))
                throw e;
            await cl.mkdir(cl.resolveRemotePath(''));
            await cl.testConnection();
        }
        await probeOpenlistConnection();
    }
    catch (e) {
        await probeOpenlistConnection();
        summary.errors.push((0, openlistErrors_1.openlistError)(e).message);
        return summary;
    }
    const selectedData = global.lx.config['backup.openlist.types'] !== undefined;
    for (const entry of cfg.userBackups) {
        if (!entry.enabled)
            continue;
        if (opts.user && entry.user !== opts.user)
            continue;
        const mode = effectiveMode(entry, cfg);
        const folders = opts.folder && opts.folder !== 'list' ? [opts.folder] : (selectedData ? ['cache'] : ['cache', 'music']);
        for (const ft of folders) {
            if (selectedData && ft !== 'cache')
                continue;
            const dir = resolveUserDir(entry, ft, cfg);
            if (!dir)
                continue;
            try {
                if (mode === 'sync')
                    await deletionDetection(entry, cl, cfg, ft, summary);
                if (mode === 'download' || mode === 'sync')
                    await downloadDirection(entry, cl, cfg, ft, summary);
                if (mode === 'sync') {
                    await uploadDirection(entry, cl, cfg, ft, summary);
                }
                else if (mode === 'upload' || mode === 'upload-delete') {
                    await uploadDirection(entry, cl, cfg, ft, summary);
                }
            }
            catch (e) {
                summary.errors.push(`${entry.user}/${ft}: ${(0, openlistErrors_1.openlistError)(e).message}`);
                if (await pauseConnection(e, cl))
                    return summary;
            }
        }
    }
    if (selectedData && !opts.user && !opts.folder)
        await backupSelectedData(cl, summary);
    // 歌单与不喜欢快照：对所有真实用户备份，不受 userBackups 用户勾选限制（传统模式默认走此路；统一数据模式仅手动 folder='list' 时补充）
    if (!selectedData || opts.folder === 'list') {
        await backupAllSnapshots(cl, cfg, summary, opts);
    }
    while (activeUploads || uploadQueue.length)
        await sleep(20);
    for (const row of (0, openlistBackupDb_1.listBackupByStatus)('failed')) {
        if (rowEnabled(row, cfg) && (!opts.user || row.user === opts.user) && (!opts.folder || row.folder_type === opts.folder))
            summary.errors.push(row.user + '/' + row.name + ': ' + row.error);
    }
    if (!selectedData && cfg.backupSystemConfig) {
        try {
            await backupSystemConfigFile(cl, cfg, summary);
        }
        catch (e) {
            summary.errors.push('system-config: ' + (e?.message || e));
        }
    }
    // 全量同步时额外留一份带时间戳的系统配置时间点副本（主镜像文件名不变）
    if (!opts.user && !opts.folder) {
        try {
            await backupSystemConfigHistory(cl, cfg, summary);
        }
        catch (e) {
            summary.errors.push('system-config-history: ' + (e?.message || e));
        }
    }
    if (!summary.errors.length && !opts.user && !opts.folder) {
        try {
            await (0, openlistRecoveryManifest_1.publishRecoveryManifest)(cl);
        }
        catch (e) {
            summary.errors.push('recovery-manifest: ' + (e?.message || e));
        }
    }
    return summary;
}
// ---------- 查询 ----------
function listBackups() {
    (0, openlistBackupDb_1.ensureBackupTables)();
    const db = (0, openlistBackupDb_1.getBackupDb)();
    const observations = (0, openlistMetadata_1.metadataObservations)(metadataSource());
    // 登记表仅表示曾经落盘；手动删除和其他删除入口不一定更新登记。
    const files = db.prepare(`
    SELECT f.*
    FROM openlist_backup_files f
    WHERE f.deleted_at IS NULL
    ORDER BY f.updated_at DESC
  `).all();
    // Only persisted content checks for the current source and exact backup fingerprint count.
    const checks = new Map();
    if (getClient()) {
        const context = integrityContext();
        for (const result of (0, openlistIntegrity_1.integrityStatus)(context.files, context.source).results)
            checks.set(result.key, result);
    }
    return files.map((f) => {
        // 数据备份内部统一登记为 _system；展示时按 music、音源和用户快照路径还原所属账号。
        // 仅覆盖展示层 user 字段，不改写 DB，避免破坏 openlist_local_files 的 user 一致性与唯一约束。
        const user = displayBackupUser(f);
        const relative = f.folder_type === 'data' ? (f.name || f.remote_path.split('/_data/')[1]) : '';
        const check = checks.get(String(f.id));
        let localExists = false;
        let localState = 'missing';
        try {
            const stat = f.local_path ? node_fs_1.default.statSync(f.local_path) : null;
            localExists = !!stat?.isFile();
            localState = !localExists ? 'missing' : f.local_mtime == null ? 'untracked'
                : stat.size !== f.size || stat.mtimeMs !== f.local_mtime ? 'changed' : 'same';
        }
        catch (error) {
            // 权限或 I/O 错误不能当作文件不存在。
            localExists = ['ENOENT', 'ENOTDIR'].includes(error?.code) ? false : null;
            localState = localExists === null ? 'error' : 'missing';
        }
        const observed = observations(f.remote_path);
        const observation = observed?.baseline === JSON.stringify([f.size, f.local_hash, f.remote_mtime]) ? observed : undefined;
        const localObservation = observations(f.remote_path, 'local');
        const unavailable = ['unavailable', 'auth_error'].includes(getOpenlistConnection().state);
        const remoteState = unavailable ? 'unavailable' : observation?.state || 'unchecked';
        const cfg = getConfig(), mode = effectiveModeFromRow(f, cfg);
        const enabled = rowEnabled(f, cfg);
        let taskState = 'completed';
        if (!enabled)
            taskState = 'paused';
        else if (f.status === 'uploading')
            taskState = 'uploading';
        else if (localState === 'error' || ['error', 'unknown'].includes(remoteState))
            taskState = 'attention';
        else if (f.status === 'failed')
            taskState = 'failed';
        else if (['changed', 'missing'].includes(remoteState)) {
            taskState = mode === 'download' ? 'download' : mode === 'sync' ? 'attention' : localExists ? 'pending' : 'attention';
        }
        else if (localState === 'changed')
            taskState = mode === 'download' ? 'attention' : 'pending';
        else if (f.status === 'pending')
            taskState = mode === 'download' ? 'download' : 'pending';
        const stale = check?.result === 'stale';
        return { ...f, error_raw: f.error || observation?.error || null, error: f.error || observation?.error ? (0, openlistErrors_1.openlistError)(f.error || observation?.error).message : null, task_state: taskState, sync_enabled: enabled, sync_mode: mode, local_state: localState, local_checked_at: Date.now(), last_manual_local_check: localObservation?.baseline === JSON.stringify([f.size, f.local_hash, f.remote_mtime]) ? localObservation.checkedAt : null, remote_state: remoteState, remote_error: observation?.error || null, remote_checked_at: observation?.checkedAt || null, verification_stale: stale, user, content_verification: check?.result || null, content_verified_at: check?.result === 'matched' ? check.checkedAt : null, backup_type: relative ? (0, backupPolicy_1.backupType)(relative) : null, local_exists: localExists, attachments: (0, openlistBackupDb_1.listAttachments)(f.id) };
    });
}
/**
 * 单文件手动重试：沿用该记录的实际传输方向，成功落盘后才返回成功。
 * 返回 { ok, message }，前端据此给出明确提示（不再笼统报“未知错误”）。
 */
async function retryBackup(id) {
    const cfg = getConfig();
    const row = (0, openlistBackupDb_1.getBackupById)(id);
    if (!row || row.deleted_at || row.status === 'deleted')
        return { ok: false, message: '备份记录不存在或已删除' };
    if (!rowEnabled(row, cfg))
        return { ok: false, message: '该用户或目录未启用 OpenList 同步' };
    if (syncJob || verifyRunning || manualTransfers || (0, backupPolicy_1.isCloudRestoreRunning)() || enqueuedIds.has('f:' + id))
        return { ok: false, message: '文件正在同步或校验，请稍后重试' };
    const cl = getClient();
    if (!cl)
        return { ok: false, message: 'OpenList 客户端不可用' };
    if (!await connectionReady(cl))
        return { ok: false, message: getOpenlistConnection().message };
    const mode = effectiveModeFromRow(row, cfg);
    const download = row.direction === 'download' || mode === 'download';
    // 不以“路径存在”判断成功。上传必须重新传输并确认大小/本地指纹；下载必须完整落盘。
    const releaseBackup = (0, backupPolicy_1.beginCloudBackup)();
    enqueuedIds.add('f:' + id);
    manualTransfers++;
    try {
        const ok = download ? await downloadOne(row, cl, mode) : await uploadOne(row, cl, mode);
        if (!ok)
            return { ok: false, message: (0, openlistBackupDb_1.getBackupById)(id)?.error || '重试失败' };
        return { ok: true, message: download ? '已重新下载' : '已重新上传并检查大小' };
    }
    catch (e) {
        return { ok: false, message: String(e?.message || e) };
    }
    finally {
        enqueuedIds.delete('f:' + id);
        manualTransfers--;
        releaseBackup();
    }
}
/**
 * 批量软删除备份记录：将指定记录及依附于它们的附件记录标记为 deleted（deleted_at），
 * 同时物理删除缓存音频副本（folder_type=cache 的本地临时副本）与所有绑定附件的本地文件；
 * 音乐库文件（folder_type=music）仅软删除记录、不删除用户实际音频，避免误删聆听源。
 * 删除前用 countLocalPathRefs 确认本地文件未被其它活跃记录引用，避免误删共享文件。
 */
async function deleteOpenlistBackups(ids, skipMainRemote = false) {
    if (!skipMainRemote && (syncJob || verifyRunning || manualTransfers))
        throw new Error('OpenList 正在同步或校验，请稍后删除');
    const release = skipMainRemote ? () => { } : (0, backupPolicy_1.beginCloudRestore)();
    try {
        const db = (0, openlistBackupDb_1.getBackupDb)();
        const cl = getClient();
        const ts = Date.now();
        const remoteFailed = [];
        let deleted = 0;
        let remoteRemoved = 0;
        for (const id of ids) {
            const row = (0, openlistBackupDb_1.getBackupById)(id);
            if (!row || row.deleted_at)
                continue;
            if (enqueuedIds.has(`f:${id}`)) {
                remoteFailed.push(`${row.remote_path} (文件正在上传，请稍后删除)`);
                continue;
            }
            const atts = (0, openlistBackupDb_1.listAttachments)(id);
            if (atts.some(a => enqueuedIds.has(`a:${a.id}`))) {
                remoteFailed.push(`${row.remote_path} (附件正在上传，请稍后删除)`);
                continue;
            }
            // 远端删除成功后才更改记录与本地文件；失败保留关联，允许原 ID 重试。
            const paths = new Set(atts.filter(a => (0, openlistBackupDb_1.countRemotePathRefs)(a.remote_path, id, a.id) === 0).map(a => a.remote_path));
            if (!skipMainRemote && (0, openlistBackupDb_1.countRemotePathRefs)(row.remote_path, id, -1) === 0)
                paths.add(row.remote_path);
            let failed = false;
            for (const remote of paths) {
                if (!remote)
                    continue;
                try {
                    if (!cl)
                        throw new Error('OpenList 未连接');
                    await cl.remove(remote);
                    remoteRemoved++;
                }
                catch (e) {
                    if (e instanceof openlistClient_1.OpenListNotFoundError)
                        continue;
                    remoteFailed.push(`${remote} (${e?.message || e})`);
                    failed = true;
                    break;
                }
            }
            if (failed)
                continue;
            // 先软删除附件记录（避免后续远程引用计数把同属本记录的附件误判为「被其它活跃记录引用」）
            // 附件：删远端（仅当无其它活跃记录引用同一远端路径）+ 删本地
            for (const a of atts) {
                if ((0, openlistBackupDb_1.unlinkAttachment)(id, a.id) > 0)
                    continue;
                db.prepare('UPDATE openlist_backup_attachments SET deleted_at = ?, status = ? WHERE id = ?').run(ts, 'deleted', a.id);
                if (a.local_path && node_fs_1.default.existsSync(a.local_path) && (0, openlistBackupDb_1.countLocalPathRefs)(a.local_path, id, a.id) === 0) {
                    try {
                        node_fs_1.default.unlinkSync(a.local_path);
                        (0, openlistBackupDb_1.softDeleteLocalFile)(row.user, a.local_path);
                    }
                    catch { /* ignore */ }
                }
            }
            // 软删除主记录
            db.prepare('UPDATE openlist_backup_files SET deleted_at = ?, status = ?, error = NULL WHERE id = ?').run(ts, 'deleted', id);
            // 主文件本地：仅 cache 类型物理删除本地临时副本（music 为用户实际文件，仅软删记录）
            if (row.folder_type === 'cache' && row.local_path && node_fs_1.default.existsSync(row.local_path) && (0, openlistBackupDb_1.countLocalPathRefs)(row.local_path, id, -1) === 0) {
                try {
                    node_fs_1.default.unlinkSync(row.local_path);
                    (0, openlistBackupDb_1.softDeleteLocalFile)(row.user, row.local_path);
                }
                catch { /* ignore */ }
            }
            removeLocalCache(row);
            deleted++;
        }
        if (remoteFailed.length) {
            console.warn('[openlist] 删除备份记录时以下远端文件未能从网盘删除（失败记录及本地文件已保留，可重试）：\n' +
                remoteFailed.join('\n'));
        }
        return { deleted, remoteRemoved, remoteFailed };
    }
    finally {
        release();
        pumpUploads();
    }
}
