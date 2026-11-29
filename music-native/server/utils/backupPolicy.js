"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BACKUP_TYPE_INFO = exports.isCloudRestoreRunning = exports.isCloudBackupRunning = exports.isCloudRestoreActive = exports.BACKUP_TYPES = void 0;
exports.beginCloudBackup = beginCloudBackup;
exports.beginCloudRestore = beginCloudRestore;
exports.normalizeBackupTypes = normalizeBackupTypes;
exports.getBackupTypes = getBackupTypes;
exports.backupType = backupType;
exports.backupLocalPath = backupLocalPath;
exports.scanBackupFiles = scanBackupFiles;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
exports.BACKUP_TYPES = ['music', 'userFiles', 'snapshots', 'userData', 'system'];
let cloudRestoreRunning = false;
let activeCloudBackups = 0;
const isCloudRestoreActive = () => cloudRestoreRunning;
exports.isCloudRestoreActive = isCloudRestoreActive;
const isCloudBackupRunning = () => activeCloudBackups > 0;
exports.isCloudBackupRunning = isCloudBackupRunning;
function beginCloudBackup() {
    if ((0, exports.isCloudRestoreRunning)())
        throw new Error('恢复维护中，不能执行云端备份');
    activeCloudBackups++;
    let released = false;
    return () => { if (!released) {
        activeCloudBackups--;
        released = true;
    } };
}
const isCloudRestoreRunning = () => cloudRestoreRunning || global.lx?.restoreMaintenance === true;
exports.isCloudRestoreRunning = isCloudRestoreRunning;
function beginCloudRestore() {
    if ((0, exports.isCloudRestoreRunning)() || activeCloudBackups)
        throw new Error('云端正在备份、校验或恢复，请等待完成；恢复维护后需重启');
    cloudRestoreRunning = true;
    return () => { cloudRestoreRunning = false; };
}
exports.BACKUP_TYPE_INFO = [
    { id: 'music', label: '歌曲与歌词', description: '当前数据目录的 music/（默认 data/music）内的歌曲、已有歌词、封面和音乐索引；不含各级 cache、数据目录外独立 music 或外部曲库。' },
    { id: 'userFiles', label: '用户音源文件', description: 'users/source 内的音源脚本、顺序和状态文件，以及上传的用户文件。' },
    { id: 'snapshots', label: '歌单、不喜欢与评分快照', description: '快照正文、snapshotInfo.json；包含没有扩展名的快照及已配置的外部歌单快照目录。' },
    { id: 'userData', label: '用户数据', description: '用户设置、播放记录、收藏与其他 JSON 数据；不包含音源文件和快照。' },
    { id: 'system', label: '系统与账户', description: 'config.js、users.json、serverInfo.json 等系统 JSON；包含账号和连接凭据。' },
];
function normalizeBackupTypes(value) {
    if (!Array.isArray(value) || value.some(v => !exports.BACKUP_TYPES.includes(v)))
        throw new Error('备份类型必须是有效类型组成的数组');
    return exports.BACKUP_TYPES.filter(v => value.includes(v));
}
function getBackupTypes(destination, config = {}) {
    const raw = config[`backup.${destination}.types`];
    if (raw !== undefined)
        return normalizeBackupTypes(raw);
    // 旧配置迁移：不再备份 cache；保留原来是否排除 music 的选择。
    return exports.BACKUP_TYPES.filter(type => !(destination === 'webdav' && type === 'music' && config['webdav.excludeMusic']));
}
function backupType(relative) {
    const rel = relative.replace(/\\/g, '/');
    const segments = rel.split('/');
    if (!rel || node_path_1.default.posix.isAbsolute(rel) || segments.some(s => !s || s === '.' || s === '..' || s.includes(':') || s.includes('\0')))
        return null;
    const lower = rel.toLowerCase();
    if (segments.some(s => s.startsWith('.') || /^(runtime|cache|logs|tmp|backups)$/i.test(s)))
        return null;
    if (/^users\/[^/]+\/music\//i.test(rel))
        return null;
    if (/\.(tmp|oltmp|part|log|lock|db|sqlite)(-(wal|shm))?$/i.test(rel) || /(^|\/)temp-|(^|\/)lx-sync-backup-/.test(lower))
        return null;
    if (lower.startsWith('music/'))
        return 'music';
    if (lower.startsWith('_snapshots/') || /^users\/[^/]+\/(list|dislike|rating)\/snapshot(\/|info\.json$)/i.test(rel))
        return 'snapshots';
    if (/^(users\/source|source|uploads)\//i.test(rel))
        return 'userFiles';
    if (/^users\/[^/]+\//i.test(rel))
        return 'userData';
    if (lower === 'config.js' || (!rel.includes('/') && lower.endsWith('.json')))
        return 'system';
    return null;
}
function contained(root, relative) {
    const base = node_path_1.default.resolve(root);
    const target = node_path_1.default.resolve(base, relative);
    if (target !== base && !target.startsWith(base + node_path_1.default.sep))
        throw new Error('备份路径超出数据目录');
    let current = target;
    while (current !== base) {
        if (node_fs_1.default.existsSync(current) && node_fs_1.default.lstatSync(current).isSymbolicLink())
            throw new Error('备份路径不能包含符号链接');
        current = node_path_1.default.dirname(current);
    }
    return target;
}
/** 云端始终保存相对路径，恢复时按本机配置重新定位，不使用云端提供的绝对路径。 */
function backupLocalPath(relative, context) {
    if (!backupType(relative))
        throw new Error('不允许的备份文件路径：' + relative);
    const rel = relative.replace(/\\/g, '/');
    if (rel === 'config.js')
        return context.configPath || node_path_1.default.join(context.dataPath, rel);
    if (rel.startsWith('_snapshots/')) {
        const external = String(context.config?.['snapshot.backupPath'] || '');
        if (!external)
            throw new Error('此备份来自外部快照目录，请先配置 snapshot.backupPath 再恢复');
        const base = node_path_1.default.isAbsolute(external) ? external : node_path_1.default.join(context.dataPath, external);
        return contained(base, rel.slice('_snapshots/'.length));
    }
    return contained(context.dataPath, rel);
}
function scanBackupFiles(context, types) {
    const files = new Map();
    const walk = (dir, prefix = '') => {
        if (!node_fs_1.default.existsSync(dir))
            return;
        for (const entry of node_fs_1.default.readdirSync(dir, { withFileTypes: true })) {
            if (entry.isSymbolicLink())
                continue;
            const rel = prefix + entry.name;
            const local = node_path_1.default.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!entry.name.startsWith('.') && !/^(runtime|cache|logs|tmp|backups|test-evidence)$/i.test(entry.name))
                    walk(local, rel + '/');
            }
            else if (entry.isFile()) {
                const type = backupType(rel);
                if (type && types.includes(type))
                    files.set(rel, local);
            }
        }
    };
    walk(context.dataPath);
    if (types.includes('system') && context.configPath && node_fs_1.default.existsSync(context.configPath))
        files.set('config.js', context.configPath);
    const snapshots = String(context.config?.['snapshot.backupPath'] || '');
    if (types.includes('snapshots') && snapshots) {
        const base = node_path_1.default.isAbsolute(snapshots) ? snapshots : node_path_1.default.join(context.dataPath, snapshots);
        // 外部快照目录只映射每个用户的 snapshot 子目录（歌单与 dislike）。
        if (node_fs_1.default.existsSync(base))
            for (const entry of node_fs_1.default.readdirSync(base, { withFileTypes: true })) {
                if (entry.isDirectory() && !entry.isSymbolicLink()) {
                    walk(node_path_1.default.join(base, entry.name, 'snapshot'), `_snapshots/${entry.name}/snapshot/`);
                    walk(node_path_1.default.join(base, entry.name, 'dislike', 'snapshot'), `_snapshots/${entry.name}/dislike/snapshot/`);
                }
            }
    }
    return files;
}
