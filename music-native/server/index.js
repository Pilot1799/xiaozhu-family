#!/usr/bin/env node
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
const module_alias_1 = __importDefault(require("module-alias"));
// @ts-ignore
module_alias_1.default.addAliases({
    '@renderer': path_1.default.join(__dirname, 'modules'),
    '@': __dirname
});
if (typeof global.navigator === 'undefined') {
    global.navigator = { userAgent: 'node.js' };
}
const log4js_1 = require("./utils/log4js.js");
const defaultConfig_1 = __importDefault(require("./defaultConfig"));
const constants_1 = require("./constants");
const utils_1 = require("./utils");
const configBackupSchedule_1 = require("./utils/configBackupSchedule");
const openlistRestoreTasks_1 = require("./server/openlist/openlistRestoreTasks");
process.on('uncaughtException', (err) => {
    console.error('[异常捕获] 未捕获的同步异常:', err);
});
process.on('unhandledRejection', (reason) => {
    if (global.lx?.config?.['debug.enabled']) {
        console.error('[异常捕获] 未处理的异步Promise拒绝:', reason);
    }
    else {
        // 非 DEBUG 模式下精简输出一行，避免第三方音源后台请求失败时刷屏
        const msg = reason?.message || reason || '未知错误';
        console.warn(`[异步警告] 脚本/网络未捕获异常: ${msg}`);
    }
});
let envParams = {};
let envUsers = [];
const envParamKeys = Object.values(constants_1.ENV_PARAMS).filter(v => v != 'LX_USER_');
const parseBool = (val) => {
    if (val === undefined || val === null || val === '')
        return undefined;
    const str = String(val).trim().toLowerCase();
    if (['true', '1', 'yes', 'y', 'on'].includes(str))
        return true;
    if (['false', '0', 'no', 'n', 'off'].includes(str))
        return false;
    return undefined;
};
const setBoolConfig = (key, val) => {
    const parsed = parseBool(val);
    if (parsed !== undefined) {
        // @ts-expect-error
        global.lx.config[key] = parsed;
    }
};
{
    const envLog = [
        ...envParamKeys.map(e => [e, process.env[e]]).filter(([k, v]) => {
            if (!v)
                return false;
            envParams[k] = v;
            return true;
        }),
        ...Object.entries(process.env)
            .filter(([k, v]) => {
            if (k.startsWith('LX_USER_') && !!v) {
                const name = k.replace('LX_USER_', '');
                if (name) {
                    envUsers.push({
                        name,
                        password: v,
                    });
                    return true;
                }
            }
            return false;
        }),
    ].map(([e, v]) => `${e}: [configured]`);
    if (envLog.length)
        console.log(`Load env: \n  ${envLog.join('\n  ')}`);
}
let lastConfigHash = '';
const getConfigHash = (filePath) => {
    try {
        if (!fs_1.default.existsSync(filePath))
            return '';
        const content = fs_1.default.readFileSync(filePath);
        return crypto_1.default.createHash('md5').update(content).digest('hex');
    }
    catch {
        return '';
    }
};
const dataPath = envParams.DATA_PATH ?? path_1.default.join(__dirname, '../data');
const resolvedConfigPath = process.env.CONFIG_PATH || path_1.default.join(dataPath, 'config.js');
// [本地配置备份] 按周期生成 config-<槽位>.js，保留可配置天数（见 configBackup.*）
let lastBackupSlot = '';
const getConfigBackupDir = () => {
    const dir = global.lx?.config['configBackup.dir'];
    if (dir && typeof dir === 'string' && dir.trim()) {
        const p = dir.trim();
        return path_1.default.isAbsolute(p) ? p : path_1.default.join(dataPath, p);
    }
    return path_1.default.join(dataPath, 'backups');
};
const getConfigBackupRetention = () => {
    const days = global.lx?.config['configBackup.retentionDays'];
    return typeof days === 'number' && days > 0 ? days : 7;
};
const pad2 = (n) => String(n).padStart(2, '0');
const getTodayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const getTimestampStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
};
// 本地快照备份文件名：snapshot_<name>-<日期_时分秒>[-序号]。每次落盘生成独立文件，不覆盖历史，可按时间点回溯。
const snapshotBackupPrefix = (name) => `snapshot_${name}-`;
const isSnapshotBackupOf = (file, name) => {
    if (file === `snapshot_${name}`)
        return true; // 兼容旧版无时间戳的副本
    const prefix = snapshotBackupPrefix(name);
    if (!file.startsWith(prefix))
        return false;
    return /^\d{4}-\d{2}-\d{2}_\d{6}(?:-\d+)?$/.test(file.slice(prefix.length));
};
// 按同一保留期清理过期的本地快照副本（snapshots/<user>/ 下的 snapshot_* 文件）
const cleanOldSnapshotBackups = (backupDir, cutoff) => {
    const root = path_1.default.join(backupDir, 'snapshots');
    if (!fs_1.default.existsSync(root))
        return;
    for (const user of fs_1.default.readdirSync(root, { withFileTypes: true })) {
        if (!user.isDirectory())
            continue;
        const dir = path_1.default.join(root, user.name);
        try {
            for (const file of fs_1.default.readdirSync(dir)) {
                if (!file.startsWith('snapshot_'))
                    continue;
                const fp = path_1.default.join(dir, file);
                try {
                    const stat = fs_1.default.statSync(fp);
                    if (stat.isFile() && stat.mtimeMs < cutoff)
                        fs_1.default.unlinkSync(fp);
                }
                catch { /* ignore */ }
            }
            if (fs_1.default.readdirSync(dir).length === 0)
                fs_1.default.rmdirSync(dir);
        }
        catch { /* ignore */ }
    }
};
// 清理超过保留期的本地配置备份与快照备份（按文件 mtime 判断）
const cleanOldConfigBackups = () => {
    const backupDir = getConfigBackupDir();
    try {
        if (!fs_1.default.existsSync(backupDir))
            return;
        const cutoff = Date.now() - getConfigBackupRetention() * 24 * 60 * 60 * 1000;
        for (const name of fs_1.default.readdirSync(backupDir)) {
            if (!/^config-.*\.js$/.test(name))
                continue;
            const fp = path_1.default.join(backupDir, name);
            try {
                if (fs_1.default.statSync(fp).mtimeMs < cutoff)
                    fs_1.default.unlinkSync(fp);
            }
            catch { /* ignore */ }
        }
        cleanOldSnapshotBackups(backupDir, cutoff);
    }
    catch (err) {
        console.error('[Config] Failed to clean old config backups:', err);
    }
};
// 迁移旧备份：当配置了自定义备份目录时，自动将默认路径（data/backups）下的历史备份搬迁过来
const migrateConfigBackups = (targetBackupDir) => {
    const legacyDir = path_1.default.join(dataPath, 'backups');
    if (path_1.default.resolve(targetBackupDir) === path_1.default.resolve(legacyDir) || !fs_1.default.existsSync(legacyDir))
        return;
    try {
        fs_1.default.mkdirSync(targetBackupDir, { recursive: true });
        for (const name of fs_1.default.readdirSync(legacyDir)) {
            if (!/^config-.*\.js$/.test(name))
                continue;
            const src = path_1.default.join(legacyDir, name);
            const dst = path_1.default.join(targetBackupDir, name);
            if (!fs_1.default.existsSync(dst)) {
                try {
                    fs_1.default.renameSync(src, dst);
                    console.log(`[Config] Migrated backup ${name} -> ${targetBackupDir}`);
                }
                catch (e) {
                    console.warn(`[Config] Failed to migrate backup ${name}:`, e);
                }
            }
        }
        if (fs_1.default.readdirSync(legacyDir).length === 0) {
            try {
                fs_1.default.rmdirSync(legacyDir);
            }
            catch { }
        }
    }
    catch (err) {
        console.warn('[Config] Error during config backup migration:', err);
    }
};
// 按配置的备份周期生成槽位键：周期≥24h 按天（同日覆盖），否则带时分（每周期一个文件）
// 备份后顺带清理过期文件
const backupConfig = () => {
    if (global.lx?.restoreMaintenance)
        return;
    if (global.lx?.config['configBackup.enable'] === false)
        return;
    const backupDir = getConfigBackupDir();
    migrateConfigBackups(backupDir);
    const intervalHours = Math.max(1, Number(global.lx?.config?.['configBackup.intervalHours']) || 24);
    const now = new Date();
    const dateStr = getTodayStr();
    const slotKey = intervalHours >= 24
        ? dateStr
        : `${dateStr}-${pad2(now.getHours())}${pad2(now.getMinutes())}`;
    if (slotKey === lastBackupSlot)
        return;
    try {
        if (!global.lx?.configPath || !fs_1.default.existsSync(global.lx.configPath))
            return;
        fs_1.default.mkdirSync(backupDir, { recursive: true });
        fs_1.default.copyFileSync(global.lx.configPath, path_1.default.join(backupDir, `config-${slotKey}.js`));
        lastBackupSlot = slotKey;
        if (global.lx) {
            global.lx.lastConfigBackupAt = Date.now();
            global.lx.lastConfigBackupError = '';
        }
        console.log(`[Config] Local backup saved to ${backupDir}/config-${slotKey}.js`);
    }
    catch (err) {
        global.lx.lastConfigBackupError = String(err);
        console.error('[Config] Failed to backup config:', err);
    }
    cleanOldConfigBackups();
};
// 本地快照备份：当本地备份开关打开时，把刚落盘的歌单/不喜欢快照复制一份带时间戳的副本到备份目录。
// 每次落盘都独立成文件（秒级时间戳 + 同秒序号），保证可按时间点回溯，不覆盖历史。
// 复用 configBackup.enable 开关与 getConfigBackupDir 目录约定（"跟配置走"）
const backupSnapshotToLocal = (srcPath, user, name) => {
    if (global.lx?.config['configBackup.enable'] === false)
        return;
    if (!srcPath || !fs_1.default.existsSync(srcPath) || !user || !name)
        return;
    const backupDir = getConfigBackupDir();
    const destDir = path_1.default.join(backupDir, 'snapshots', user);
    try {
        fs_1.default.mkdirSync(destDir, { recursive: true });
        const base = `${snapshotBackupPrefix(name)}${getTimestampStr()}`;
        let dest = path_1.default.join(destDir, base);
        let seq = 1;
        while (fs_1.default.existsSync(dest))
            dest = path_1.default.join(destDir, `${base}-${seq++}`);
        fs_1.default.copyFileSync(srcPath, dest);
    }
    catch (err) {
        console.error('[Config] Failed to backup snapshot locally:', err);
    }
};
// 删除某个快照时，清理其所有本地历史副本（含旧版无时间戳副本），避免孤儿文件
const removeSnapshotLocalBackups = (user, name) => {
    if (!user || !name)
        return;
    const destDir = path_1.default.join(getConfigBackupDir(), 'snapshots', user);
    if (!fs_1.default.existsSync(destDir))
        return;
    try {
        for (const file of fs_1.default.readdirSync(destDir)) {
            if (!isSnapshotBackupOf(file, name))
                continue;
            try {
                fs_1.default.unlinkSync(path_1.default.join(destDir, file));
            }
            catch { /* ignore */ }
        }
    }
    catch (err) {
        console.error('[Config] Failed to remove snapshot local backups:', err);
    }
};
// 手动立即备份一次（精确到秒时间戳，不覆盖当天的自动备份）
const backupConfigNow = () => {
    const backupDir = getConfigBackupDir();
    try {
        if (!global.lx?.configPath || !fs_1.default.existsSync(global.lx.configPath)) {
            return { success: false, error: 'Config file not found' };
        }
        fs_1.default.mkdirSync(backupDir, { recursive: true });
        const base = `config-manual-${getTimestampStr()}`;
        let filename = `${base}.js`;
        let seq = 1;
        while (fs_1.default.existsSync(path_1.default.join(backupDir, filename)))
            filename = `${base}-${seq++}.js`;
        fs_1.default.copyFileSync(global.lx.configPath, path_1.default.join(backupDir, filename));
        global.lx.lastConfigBackupAt = Date.now();
        global.lx.lastConfigBackupError = '';
        console.log(`[Config] Manual backup saved to ${backupDir}/${filename}`);
        return { success: true, filename };
    }
    catch (err) {
        console.error('[Config] Failed to perform manual backup:', err);
        return { success: false, error: err.message || String(err) };
    }
};
const saveConfigToFile = () => {
    if (global.lx?.restoreMaintenance)
        return;
    const content = `module.exports = ${JSON.stringify(global.lx.config, null, 2)}`;
    const temporary = `${global.lx.configPath}.${process.pid}.${crypto_1.default.randomUUID()}.tmp`;
    try {
        const targetDir = path_1.default.dirname(global.lx.configPath);
        if (!fs_1.default.existsSync(targetDir)) {
            fs_1.default.mkdirSync(targetDir, { recursive: true });
        }
        const mode = fs_1.default.existsSync(global.lx.configPath) ? fs_1.default.statSync(global.lx.configPath).mode & 0o777 : 0o600;
        fs_1.default.writeFileSync(temporary, content, { mode });
        fs_1.default.renameSync(temporary, global.lx.configPath);
        lastConfigHash = crypto_1.default.createHash('md5').update(content).digest('hex');
        // console.log('Current memory config saved to ' + global.lx.configPath)
        backupConfig();
    }
    catch (err) {
        console.error('Failed to save config file:', err);
        throw err;
    }
    finally {
        try {
            fs_1.default.rmSync(temporary, { force: true });
        }
        catch { /* 保留原始保存错误 */ }
    }
};
global.lx = {
    logPath: envParams.LOG_PATH ?? path_1.default.join(__dirname, '../logs'),
    dataPath,
    userPath: path_1.default.join(dataPath, constants_1.File.userDir),
    config: defaultConfig_1.default,
    staticPath: process.env.STATIC_PATH ?? path_1.default.join(process.cwd(), 'public'),
    configPath: resolvedConfigPath,
    restoreMaintenance: (0, openlistRestoreTasks_1.hasInterruptedRestore)(dataPath) || require('./server/backup/webdavRestoreTasks.js').hasInterruptedRestore(dataPath),
    saveConfig: saveConfigToFile,
    backupConfigNow,
    getConfigBackupDir,
    backupSnapshotToLocal,
    removeSnapshotLocalBackups,
};
const mergeConfigFileEnv = (config) => {
    const envLog = [];
    for (const [k, v] of Object.entries(config).filter(([k]) => k.startsWith('env.'))) {
        const envKey = k.replace('env.', '');
        let value = String(v);
        if (envParamKeys.includes(envKey)) {
            if (envParams[envKey] == null) {
                envLog.push(`${envKey}: [configured]`);
                envParams[envKey] = value;
            }
        }
        else if (envKey.startsWith('LX_USER_') && value) {
            const name = k.replace('LX_USER_', '');
            if (name) {
                envUsers.push({
                    name,
                    password: value,
                });
                envLog.push(`${envKey}: [configured]`);
            }
        }
    }
    if (envLog.length)
        console.log(`Load config file env:\n  ${envLog.join('\n  ')}`);
};
const margeConfig = (p) => {
    let config;
    try {
        config = path_1.default.extname(p) == '.js'
            ? require(p)
            : JSON.parse(fs_1.default.readFileSync(p).toString());
    }
    catch (err) {
        console.warn('Read config error: ' + err.message);
        return false;
    }
    const newConfig = { ...global.lx.config };
    for (const key of Object.keys(defaultConfig_1.default)) {
        // @ts-expect-error
        if (config[key] !== undefined)
            newConfig[key] = config[key];
    }
    // [向后兼容] 旧版 Subsonic 独立端口靠 subsonic.port > 0 直接监听，无 standalone 开关概念。
    // 升级到引入 subsonic.standalone（默认 false）的版本后，旧配置缺失该键会按默认值静默关闭独立端口，
    // 造成「升级前已有端口值却被关掉」。故对「原始 config 缺开关键且有端口值(>0)」的旧配置默认视为开启；
    // 仅当原始 config 未显式设置该键时生效（用户显式设为 false 则尊重其意图，不被覆盖）。
    if (config['subsonic.standalone'] === undefined && (Number(config['subsonic.port']) || 0) > 0) {
        newConfig['subsonic.standalone'] = true;
    }
    console.log('[配置] 加载配置文件: ' + p);
    if (newConfig.users.length) {
        const users = [];
        for (const user of newConfig.users) {
            users.push({
                ...user,
                dataPath: '',
            });
        }
        newConfig.users = users;
    }
    if (config['openlist.playback.enable'] === undefined && config['subsonic.playCacheFirstUseOpenlist'] === true && config['subsonic.playCacheFirst'] === true)
        newConfig['openlist.playback.enable'] = true;
    global.lx.config = newConfig;
    mergeConfigFileEnv(config);
    global.lx.rescheduleConfigBackup?.();
    return true;
};
// 配置文件加载与平滑迁移
const activeConfigPath = global.lx.configPath;
const rootLegacyConfigPath = path_1.default.join(process.cwd(), 'config.js');
const bundledConfigPath = path_1.default.join(__dirname, '../config.js');
if (fs_1.default.existsSync(activeConfigPath)) {
    margeConfig(activeConfigPath);
}
else {
    // 如果当前目标配置文件尚不存在（例如首次启动或从旧版升级）
    // 优先尝试从根目录的旧 config.js 迁移过来
    const candidateLegacy = fs_1.default.existsSync(rootLegacyConfigPath)
        ? rootLegacyConfigPath
        : (fs_1.default.existsSync(bundledConfigPath) ? bundledConfigPath : null);
    if (candidateLegacy && path_1.default.resolve(candidateLegacy) !== path_1.default.resolve(activeConfigPath)) {
        try {
            const targetDir = path_1.default.dirname(activeConfigPath);
            if (!fs_1.default.existsSync(targetDir)) {
                fs_1.default.mkdirSync(targetDir, { recursive: true });
            }
            fs_1.default.copyFileSync(candidateLegacy, activeConfigPath);
            console.log(`[Config] Initialized config in data dir: copied ${candidateLegacy} -> ${activeConfigPath}`);
            margeConfig(activeConfigPath);
        }
        catch (e) {
            console.warn(`[Config] Failed to copy legacy config to ${activeConfigPath}:`, e.message);
            margeConfig(candidateLegacy);
        }
    }
}
// 显式指定的 CONFIG_PATH 具有最高配置文件优先级
if (envParams.CONFIG_PATH && fs_1.default.existsSync(envParams.CONFIG_PATH) && path_1.default.resolve(envParams.CONFIG_PATH) !== path_1.default.resolve(activeConfigPath)) {
    margeConfig(envParams.CONFIG_PATH);
}
if (envParams.PROXY_HEADER) {
    global.lx.config['proxy.enabled'] = true;
    global.lx.config['proxy.header'] = envParams.PROXY_HEADER;
}
if (envParams.MAX_SNAPSHOT_NUM) {
    const num = parseInt(envParams.MAX_SNAPSHOT_NUM);
    if (!isNaN(num))
        global.lx.config.maxSnapshotNum = num;
}
if (envParams.LIST_ADD_MUSIC_LOCATION_TYPE) {
    switch (envParams.LIST_ADD_MUSIC_LOCATION_TYPE) {
        case 'top':
        case 'bottom':
            global.lx.config['list.addMusicLocationType'] = envParams.LIST_ADD_MUSIC_LOCATION_TYPE;
            break;
    }
}
if (envParams.ADMIN_PASSWORD) {
    global.lx.config['admin.password'] = envParams.ADMIN_PASSWORD;
}
if (envParams.WEBDAV_ENABLE !== undefined) {
    setBoolConfig('webdav.enable', envParams.WEBDAV_ENABLE);
}
if (envParams.WEBDAV_URL) {
    global.lx.config['webdav.url'] = envParams.WEBDAV_URL;
}
if (envParams.WEBDAV_USERNAME) {
    global.lx.config['webdav.username'] = envParams.WEBDAV_USERNAME;
}
if (envParams.WEBDAV_PASSWORD) {
    global.lx.config['webdav.password'] = envParams.WEBDAV_PASSWORD;
}
if (envParams.WEBDAV_SYNC_PATH) {
    global.lx.config['webdav.syncPath'] = envParams.WEBDAV_SYNC_PATH;
}
if (envParams.WEBDAV_BACKUP_PATH) {
    global.lx.config['webdav.backupPath'] = envParams.WEBDAV_BACKUP_PATH;
}
if (envParams.SYNC_INTERVAL) {
    const interval = parseInt(envParams.SYNC_INTERVAL);
    if (!isNaN(interval))
        global.lx.config['sync.interval'] = interval;
}
if (envParams.BACKUP_INTERVAL) {
    const backupInterval = parseInt(envParams.BACKUP_INTERVAL);
    if (!isNaN(backupInterval))
        global.lx.config['sync.backupInterval'] = backupInterval;
}
if (envParams.WEBDAV_EXCLUDE_CACHE !== undefined) {
    setBoolConfig('webdav.excludeCache', envParams.WEBDAV_EXCLUDE_CACHE);
}
if (envParams.WEBDAV_EXCLUDE_MUSIC !== undefined) {
    setBoolConfig('webdav.excludeMusic', envParams.WEBDAV_EXCLUDE_MUSIC);
}
if (envParams.USER_ENABLE_PATH !== undefined) {
    setBoolConfig('user.enablePath', envParams.USER_ENABLE_PATH);
}
if (envParams.USER_ENABLE_ROOT !== undefined) {
    setBoolConfig('user.enableRoot', envParams.USER_ENABLE_ROOT);
}
if (envParams.ENABLE_DEBUG !== undefined) {
    setBoolConfig('debug.enabled', envParams.ENABLE_DEBUG);
}
if (envParams.PORT) {
    const port = parseInt(envParams.PORT, 10);
    if (!isNaN(port) && port > 0)
        global.lx.config.port = port;
}
if (envParams.PLAYER_NAME) {
    global.lx.config['player.name'] = envParams.PLAYER_NAME;
}
if (envParams.ENABLE_WEBPLAYER_AUTH !== undefined) {
    setBoolConfig('player.enableAuth', envParams.ENABLE_WEBPLAYER_AUTH);
}
if (envParams.WEBPLAYER_PASSWORD) {
    global.lx.config['player.password'] = envParams.WEBPLAYER_PASSWORD;
}
if (envParams.DISABLE_TELEMETRY !== undefined) {
    setBoolConfig('disableTelemetry', envParams.DISABLE_TELEMETRY);
}
if (envParams.ENABLE_PUBLIC_USER_RESTRICTION !== undefined) {
    setBoolConfig('user.enablePublicRestriction', envParams.ENABLE_PUBLIC_USER_RESTRICTION);
}
if (envParams.ENABLE_PUBLIC_NON_ADMIN_LOCAL_MUSIC !== undefined) {
    setBoolConfig('user.enablePublicNonAdminLocalMusic', envParams.ENABLE_PUBLIC_NON_ADMIN_LOCAL_MUSIC);
}
if (envParams.ENABLE_PUBLIC_NON_ADMIN_BROWSER_DOWNLOAD !== undefined) {
    setBoolConfig('user.enablePublicNonAdminBrowserDownload', envParams.ENABLE_PUBLIC_NON_ADMIN_BROWSER_DOWNLOAD);
}
if (envParams.ENABLE_PUBLIC_NON_ADMIN_SERVER_CACHE !== undefined) {
    setBoolConfig('user.enablePublicNonAdminServerCache', envParams.ENABLE_PUBLIC_NON_ADMIN_SERVER_CACHE);
}
if (envParams.ENABLE_PUBLIC_FAVORITES !== undefined) {
    setBoolConfig('user.enablePublicFavorites', envParams.ENABLE_PUBLIC_FAVORITES);
}
if (envParams.ENABLE_PUBLIC_NON_ADMIN_ACCESS !== undefined) {
    setBoolConfig('user.enablePublicNonAdminAccess', envParams.ENABLE_PUBLIC_NON_ADMIN_ACCESS);
}
if (envParams.ENABLE_CUSTOM_MUSIC_DIR !== undefined) {
    setBoolConfig('user.enableCustomMusicDir', envParams.ENABLE_CUSTOM_MUSIC_DIR);
}
if (envParams.ENABLE_LOGIN_USER_CACHE_RESTRICTION !== undefined) {
    setBoolConfig('user.enableLoginCacheRestriction', envParams.ENABLE_LOGIN_USER_CACHE_RESTRICTION);
}
if (envParams.ENABLE_CACHE_SIZE_LIMIT !== undefined) {
    setBoolConfig('user.enableCacheSizeLimit', envParams.ENABLE_CACHE_SIZE_LIMIT);
}
if (envParams.CACHE_SIZE_LIMIT) {
    global.lx.config['user.cacheSizeLimit'] = parseInt(envParams.CACHE_SIZE_LIMIT) || 2000;
}
if (envParams.PROXY_ALL_ENABLED !== undefined) {
    setBoolConfig('proxy.all.enabled', envParams.PROXY_ALL_ENABLED);
}
if (envParams.PROXY_ALL_ADDRESS) {
    global.lx.config['proxy.all.address'] = envParams.PROXY_ALL_ADDRESS;
}
if (envParams.ADMIN_PATH !== undefined) {
    global.lx.config['admin.path'] = envParams.ADMIN_PATH;
}
if (envParams.PLAYER_PATH !== undefined) {
    global.lx.config['player.path'] = envParams.PLAYER_PATH;
}
if (envParams.SUBSONIC_ENABLE !== undefined) {
    setBoolConfig('subsonic.enable', envParams.SUBSONIC_ENABLE);
}
if (envParams.SUBSONIC_PATH !== undefined) {
    global.lx.config['subsonic.path'] = envParams.SUBSONIC_PATH;
}
if (envParams.SUBSONIC_PORT !== undefined) {
    const port = parseInt(envParams.SUBSONIC_PORT, 10);
    if (!isNaN(port) && port >= 0)
        global.lx.config['subsonic.port'] = port;
}
if (envParams.SUBSONIC_ENABLE_DEBUG !== undefined) {
    setBoolConfig('subsonic.enableDebug', envParams.SUBSONIC_ENABLE_DEBUG);
}
if (envParams.SUBSONIC_ONLINE_SEARCH !== undefined) {
    setBoolConfig('subsonic.onlineSearch', envParams.SUBSONIC_ONLINE_SEARCH);
}
if (envParams.SUBSONIC_ONLINE_SEARCH_MODE) {
    const mode = envParams.SUBSONIC_ONLINE_SEARCH_MODE;
    if (['fallback', 'merge', 'local_only'].includes(mode)) {
        global.lx.config['subsonic.onlineSearchMode'] = mode;
    }
}
if (envParams.SUBSONIC_ONLINE_SEARCH_SOURCES) {
    global.lx.config['subsonic.onlineSearchSources'] = envParams.SUBSONIC_ONLINE_SEARCH_SOURCES;
}
if (envParams.SUBSONIC_PUBLIC_LEADERBOARDS !== undefined) {
    setBoolConfig('subsonic.publicLeaderboards', envParams.SUBSONIC_PUBLIC_LEADERBOARDS);
}
if (envParams.SUBSONIC_LEADERBOARD_SOURCE) {
    const src = envParams.SUBSONIC_LEADERBOARD_SOURCE.trim().toLowerCase();
    if (['tx', 'wy', 'kg', 'kw', 'mg'].includes(src)) {
        global.lx.config['subsonic.leaderboardSource'] = src;
    }
}
if (envParams.SUBSONIC_LYRIC_TRANSLATION !== undefined) {
    setBoolConfig('subsonic.lyricTranslation', envParams.SUBSONIC_LYRIC_TRANSLATION);
}
if (envParams.SUBSONIC_CACHE_ON_PLAY !== undefined) {
    setBoolConfig('subsonic.cacheOnPlay', envParams.SUBSONIC_CACHE_ON_PLAY);
}
if (envParams.SUBSONIC_PLAY_CACHE_FIRST !== undefined) {
    setBoolConfig('subsonic.playCacheFirst', envParams.SUBSONIC_PLAY_CACHE_FIRST);
}
if (envParams.SUBSONIC_QUALITY_ENABLED !== undefined) {
    setBoolConfig('subsonic.quality.enabled', envParams.SUBSONIC_QUALITY_ENABLED);
}
if (envParams.SUBSONIC_QUALITY_PRIORITY) {
    global.lx.config['subsonic.quality.priority'] = envParams.SUBSONIC_QUALITY_PRIORITY.split(',').map((s) => s.trim()).filter(Boolean).join(',');
}
if (envParams.SUBSONIC_SOURCE_PRIORITY) {
    global.lx.config['subsonic.source.priority'] = envParams.SUBSONIC_SOURCE_PRIORITY.split(',').map((s) => s.trim()).filter(Boolean).join(',');
}
if (envParams.SUBSONIC_SOURCE_CROSS_PLATFORM !== undefined) {
    setBoolConfig('subsonic.source.crossPlatform', envParams.SUBSONIC_SOURCE_CROSS_PLATFORM);
}
if (envParams.SUBSONIC_SOURCE_AUTOSWITCH_CUSTOM !== undefined) {
    setBoolConfig('subsonic.source.autoSwitchCustom', envParams.SUBSONIC_SOURCE_AUTOSWITCH_CUSTOM);
}
if (envParams.ARTIST_MAX_FETCH_PAGES) {
    const pages = parseInt(envParams.ARTIST_MAX_FETCH_PAGES, 10);
    if (!isNaN(pages) && pages > 0)
        global.lx.config['artist.maxFetchPages'] = pages;
}
if (envParams.CACHE_NAMING_PATTERN) {
    global.lx.config['cache.namingPattern'] = envParams.CACHE_NAMING_PATTERN;
}
if (envParams.SYSTEM_ALLOW_UNSAFE_VM !== undefined) {
    setBoolConfig('system.allowUnsafeVM', envParams.SYSTEM_ALLOW_UNSAFE_VM);
}
if (envParams.SINGER_SOURCE_PRIORITY !== undefined) {
    const priority = envParams.SINGER_SOURCE_PRIORITY.split(',').filter(s => s === 'tx' || s === 'wy');
    if (priority.length > 0)
        global.lx.config['singer.sourcePriority'] = priority;
}
if (envParams.CONFIG_BACKUP_ENABLE !== undefined) {
    setBoolConfig('configBackup.enable', envParams.CONFIG_BACKUP_ENABLE);
}
if (envParams.CONFIG_BACKUP_RETENTION_DAYS) {
    const days = parseInt(envParams.CONFIG_BACKUP_RETENTION_DAYS, 10);
    if (!isNaN(days) && days > 0)
        global.lx.config['configBackup.retentionDays'] = days;
}
if (envParams.CONFIG_BACKUP_DIR !== undefined) {
    const dir = String(envParams.CONFIG_BACKUP_DIR).trim();
    if (/[<>"|?*]/.test(dir)) {
        console.warn(`[Config] 环境变量 CONFIG_BACKUP_DIR 包含非法字符 ("${dir}")，已忽略并回退到默认目录`);
        global.lx.config['configBackup.dir'] = '';
    }
    else {
        global.lx.config['configBackup.dir'] = dir;
    }
}
if (envParams.SNAPSHOT_BACKUP_PATH !== undefined) {
    const snapPath = String(envParams.SNAPSHOT_BACKUP_PATH).trim();
    if (/[<>"|?*]/.test(snapPath)) {
        console.warn(`[Config] 环境变量 SNAPSHOT_BACKUP_PATH 包含非法字符 ("${snapPath}")，已忽略并回退到默认目录`);
        global.lx.config['snapshot.backupPath'] = '';
    }
    else {
        global.lx.config['snapshot.backupPath'] = snapPath;
    }
}
if (envParams.SERVER_NAME) {
    global.lx.config.serverName = envParams.SERVER_NAME;
}
// 代理地址合法性校验与清洗（支持 http:, https:, socks:, socks4:, socks5:）
const sanitizeProxyAddress = (address, fieldName) => {
    if (!address || typeof address !== 'string')
        return '';
    const trimmed = address.trim();
    if (!trimmed)
        return '';
    try {
        const parsed = new URL(trimmed);
        if (['http:', 'https:', 'socks:', 'socks4:', 'socks5:'].includes(parsed.protocol)) {
            return trimmed;
        }
        console.warn(`[Config] ${fieldName} 协议不受支持 ("${parsed.protocol}")，仅支持 http/https/socks5，已清空为默认直连`);
        return '';
    }
    catch {
        console.warn(`[Config] ${fieldName} 填入非法代理地址 ("${trimmed}")，已清空为默认直连`);
        return '';
    }
};
// 启动阶段清洗各代理地址
global.lx.config['proxy.all.address'] = sanitizeProxyAddress(global.lx.config['proxy.all.address'], 'proxy.all.address');
['music', 'customSource', 'app'].forEach(cat => {
    const kAddress = `proxy.${cat}.address`;
    const val = global.lx.config[kAddress];
    if (val) {
        global.lx.config[kAddress] = sanitizeProxyAddress(val, kAddress);
    }
});
// Subsonic 路径冗余校正（确保以 / 开头，去除尾部多余斜杠）
if (typeof global.lx.config['subsonic.path'] === 'string') {
    let subPath = global.lx.config['subsonic.path'].trim();
    if (!subPath.startsWith('/'))
        subPath = '/' + subPath;
    subPath = subPath.replace(/\/+$/, '') || '/rest';
    global.lx.config['subsonic.path'] = subPath;
}
// 缓存大小边界防护（避免 <= 0 的非法值）
if (typeof global.lx.config['user.cacheSizeLimit'] === 'number') {
    if (isNaN(global.lx.config['user.cacheSizeLimit']) || global.lx.config['user.cacheSizeLimit'] <= 0) {
        global.lx.config['user.cacheSizeLimit'] = 2000;
    }
}
if (envUsers.length) {
    const users = [];
    let u;
    for (let user of envUsers) {
        let isLikeJSON = true;
        try {
            u = JSON.parse(user.password);
        }
        catch {
            isLikeJSON = false;
        }
        if (isLikeJSON && typeof u == 'object') {
            users.push({
                name: user.name,
                ...u,
                dataPath: '',
            });
        }
        else {
            users.push({
                name: user.name,
                password: user.password,
                dataPath: '',
            });
        }
    }
    global.lx.config.users = users;
}
const exit = (message) => {
    console.error(message);
    process.exit(0);
};
const checkAndCreateDir = (path) => {
    try {
        (0, utils_1.checkAndCreateDirSync)(path);
    }
    catch (e) {
        if (e.code !== 'EEXIST') {
            exit(`Could not set up log directory, error was: ${e.message}`);
        }
    }
};
const checkUserConfig = (users) => {
    const userNames = [];
    const passwords = [];
    // 允许重复密码的条件：开启了路径模式 且 关闭了根路径模式
    const allowDuplicatePasswords = global.lx.config['user.enablePath'] && !global.lx.config['user.enableRoot'];
    for (const user of users) {
        if (userNames.includes(user.name))
            exit('User name duplicate: ' + user.name);
        if (!allowDuplicatePasswords && passwords.includes(user.password))
            exit('User password duplicate (value redacted)');
        userNames.push(user.name);
        passwords.push(user.password);
    }
};
checkAndCreateDir(global.lx.logPath);
checkAndCreateDir(global.lx.dataPath);
checkAndCreateDir(global.lx.userPath);
checkAndCreateDir(global.lx.userPath);
// Load users from users.json if exists
const usersJsonPath = path_1.default.join(global.lx.dataPath, 'users.json');
if (fs_1.default.existsSync(usersJsonPath)) {
    try {
        const users = JSON.parse(fs_1.default.readFileSync(usersJsonPath, 'utf-8'));
        if (Array.isArray(users)) {
            console.log('[用户] 从 users.json 加载用户列表');
            global.lx.config.users = users.map(u => ({ ...u, dataPath: '' }));
        }
    }
    catch (err) {
        console.error('[用户] 加载 users.json 失败:', err);
    }
}
else {
    // Save initial users to users.json
    try {
        fs_1.default.writeFileSync(usersJsonPath, JSON.stringify(global.lx.config.users.map(u => ({
            name: u.name,
            password: u.password,
            maxSnapshotNum: u.maxSnapshotNum,
            'list.addMusicLocationType': u['list.addMusicLocationType'],
            enableCustomMusicDir: u.enableCustomMusicDir,
            customMusicDir: u.customMusicDir,
            allowOperateCustomMusicDir: u.allowOperateCustomMusicDir,
            allowWriteCustomMusicDir: u.allowWriteCustomMusicDir,
        })), null, 2));
    }
    catch (err) {
        console.error('[用户] 保存 users.json 失败:', err);
    }
}
checkUserConfig(global.lx.config.users);
console.log(`[用户] 已注册用户:
${global.lx.config.users.map(user => `  ${user.name}`).join('\n') || '  (暂无用户)'}
`);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { getUserDirname } = require('./user/index.js');
let hasUserCustomDirModified = false;
for (const user of global.lx.config.users) {
    const dataPath = path_1.default.join(global.lx.userPath, getUserDirname(user.name));
    checkAndCreateDir(dataPath);
    user.dataPath = dataPath;
    if (user.enableCustomMusicDir) {
        let isValid = false;
        if (user.customMusicDir && typeof user.customMusicDir === 'string' && user.customMusicDir.trim()) {
            const resolvedDir = path_1.default.resolve(user.customMusicDir.trim());
            try {
                if (fs_1.default.existsSync(resolvedDir) && fs_1.default.statSync(resolvedDir).isDirectory()) {
                    isValid = true;
                }
            }
            catch {
                isValid = false;
            }
        }
        if (!isValid) {
            console.warn(`[StartupCheck] 用户 ${user.name} 的自定义歌曲目录 [${user.customMusicDir || ''}] 无效，已自动关闭自定义目录功能并清除路径`);
            user.enableCustomMusicDir = false;
            user.customMusicDir = '';
            hasUserCustomDirModified = true;
        }
    }
}
if (hasUserCustomDirModified) {
    saveConfigToFile();
    try {
        fs_1.default.writeFileSync(usersJsonPath, JSON.stringify(global.lx.config.users.map(u => ({
            name: u.name,
            password: u.password,
            maxSnapshotNum: u.maxSnapshotNum,
            'list.addMusicLocationType': u['list.addMusicLocationType'],
            enableCustomMusicDir: u.enableCustomMusicDir,
            customMusicDir: u.customMusicDir,
            allowOperateCustomMusicDir: u.allowOperateCustomMusicDir,
            allowWriteCustomMusicDir: u.allowWriteCustomMusicDir,
        })), null, 2));
    }
    catch (err) {
        console.error('Failed to update users.json after custom dir cleanup', err);
    }
}
(0, log4js_1.initLogger)();
/**
 * Normalize a port into a number, string, or false.
 */
function normalizePort(val) {
    const port = parseInt(val, 10);
    if (isNaN(port) || port < 1) {
        // named pipe
        exit(`port illegal: ${val}`);
    }
    return port;
}
/**
 * Get port from environment and store in Express.
 */
// const port = normalizePort(envParams.PORT ?? '9527')
// const bindIP = envParams.BIND_IP ?? '127.0.0.1'
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createModuleEvent } = require('./event.js');
createModuleEvent();
// eslint-disable-next-line @typescript-eslint/no-var-requires
require('./utils/migrate/index.js').default(global.lx.dataPath, global.lx.userPath);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { startServer, reloadServerData } = require('./server/index.js');
// 初始化 WebDAV 同步
// eslint-disable-next-line @typescript-eslint/no-var-requires
const WebDAVSync = require('./utils/webdavSync.js').default;
const webdavSync = new WebDAVSync({
    enable: global.lx.config['webdav.enable'],
    url: global.lx.config['webdav.url'],
    username: global.lx.config['webdav.username'],
    password: global.lx.config['webdav.password'],
    syncPath: global.lx.config['webdav.syncPath'],
    backupPath: global.lx.config['webdav.backupPath'],
    retentionCount: global.lx.config['webdav.retentionCount'],
    retentionDays: global.lx.config['webdav.retentionDays'],
    interval: global.lx.config['sync.interval'],
    backupInterval: global.lx.config['sync.backupInterval'],
    excludeCache: global.lx.config['webdav.excludeCache'],
    excludeMusic: global.lx.config['webdav.excludeMusic'],
    types: global.lx.config['backup.webdav.types'],
    mirrorDeletes: global.lx.config['backup.webdav.mirrorDeletes'],
}, global.lx.dataPath);
// 导出 webdavSync 实例供全局使用
global.lx.webdavSync = webdavSync;
// 启动恢复完成后才开放服务，避免边播放/写入边覆盖数据。
const startupWebdavRestore = (async () => {
    if (webdavSync.isConfigured() && global.lx.config['backup.webdav.restoreOnStartup'] && !global.lx.restoreMaintenance) {
        const success = await webdavSync.restoreFromRemote({ startup: true });
        if (success) {
            await reloadServerData(true);
            global.lx.restoreMaintenance = false;
            saveConfigToFile();
        }
        else
            console.error('[WebDAV] 启动恢复失败，保留维护状态；请检查恢复记录后重启');
    }
    if (webdavSync.isConfigured() && !global.lx.restoreMaintenance)
        webdavSync.startAutoSync();
})();
// [新增] 确保数据目录下的 _open 及 _open/library 目录存在 (用于公共受限资源 & 公开收藏)
const openDir = path_1.default.join(global.lx.userPath, '_open');
const openLibDir = path_1.default.join(openDir, 'library');
if (!fs_1.default.existsSync(openDir)) {
    fs_1.default.mkdirSync(openDir, { recursive: true });
}
if (!fs_1.default.existsSync(openLibDir)) {
    fs_1.default.mkdirSync(openLibDir, { recursive: true });
}
// 启动前最后保存一次合并后的配置，确保环境变量被固化到 config.js 中
saveConfigToFile();
// 本地配置备份调度：每 N 小时一次，可选锚点时间（HH:MM）对齐到该时刻首次触发
let configBackupTimer;
const scheduleConfigBackup = (previous) => {
    if (global.lx.config['configBackup.enable'] === false) {
        global.lx.nextConfigBackupAt = 0;
        return;
    }
    const intervalHours = Math.min(8760, Math.max(1, Number(global.lx?.config?.['configBackup.intervalHours']) || 24));
    const intervalMs = intervalHours * 60 * 60 * 1000;
    const anchor = String(global.lx?.config?.['configBackup.scheduleTime'] ?? '00:00').trim();
    const now = Date.now();
    const nextRun = (0, configBackupSchedule_1.getNextConfigBackupTime)(anchor, intervalMs, now, previous);
    if (global.lx)
        global.lx.nextConfigBackupAt = nextRun;
    const arm = () => {
        configBackupTimer = setTimeout(() => {
            if (Date.now() < nextRun) {
                arm();
                return;
            }
            backupConfig();
            scheduleConfigBackup(nextRun);
        }, (0, configBackupSchedule_1.configBackupTimerDelay)(nextRun, Date.now()));
        configBackupTimer.unref();
    };
    arm();
};
// 启动即备份一次，并按当前配置调度后续自动备份
backupConfig();
scheduleConfigBackup();
if (global.lx)
    global.lx.rescheduleConfigBackup = () => {
        if (configBackupTimer)
            clearTimeout(configBackupTimer);
        scheduleConfigBackup();
    };
// 每日清理过期本地配置备份（保留最近 N 天；即便备份被禁用也照常执行）
cleanOldConfigBackups();
const configCleanupTimer = setInterval(cleanOldConfigBackups, 24 * 60 * 60 * 1000);
if (typeof configCleanupTimer.unref === 'function')
    configCleanupTimer.unref();
void startupWebdavRestore.then(() => startServer(global.lx.config.port, '0.0.0.0')).catch(error => {
    global.lx.restoreMaintenance = true;
    console.error('[WebDAV] 启动恢复加载失败:', error);
    startServer(global.lx.config.port, '0.0.0.0');
});
// 监控配置文件变动以实现热重载 (由于 nodemon 已忽略该文件)
const activeWatcherConfigPath = global.lx.configPath;
if (fs_1.default.existsSync(activeWatcherConfigPath)) {
    lastConfigHash = getConfigHash(activeWatcherConfigPath);
    let debounceTimer = null;
    fs_1.default.watch(activeWatcherConfigPath, (event) => {
        if (global.lx.restoreMaintenance)
            return;
        if (event === 'change') {
            if (debounceTimer)
                clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                if (global.lx.restoreMaintenance)
                    return;
                const currentHash = getConfigHash(activeWatcherConfigPath);
                // 如果内容未发生实质改变（如内部写配置触发的 fs.watch 事件），跳过热重载
                if (currentHash && currentHash === lastConfigHash)
                    return;
                lastConfigHash = currentHash;
                console.log(`Detected external config file change (${activeWatcherConfigPath}), hot-reloading...`);
                try {
                    delete require.cache[require.resolve(activeWatcherConfigPath)];
                    margeConfig(activeWatcherConfigPath);
                    // 重新初始化各模块以使用新配置（如果需要）
                    if (global.lx.webdavSync) {
                        global.lx.webdavSync.updateConfig({
                            enable: global.lx.config['webdav.enable'],
                            url: global.lx.config['webdav.url'],
                            username: global.lx.config['webdav.username'],
                            password: global.lx.config['webdav.password'],
                            syncPath: global.lx.config['webdav.syncPath'],
                            backupPath: global.lx.config['webdav.backupPath'],
                            retentionCount: global.lx.config['webdav.retentionCount'],
                            retentionDays: global.lx.config['webdav.retentionDays'],
                            interval: global.lx.config['sync.interval'],
                            backupInterval: global.lx.config['sync.backupInterval'],
                        });
                    }
                }
                catch (e) {
                    console.error('Hot-reload config file failed:', e);
                }
            }, 500);
        }
    });
}
