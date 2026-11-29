"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.cleanupCacheDirectory = exports.CacheUsageGuard = exports.collectCacheMediaAsync = exports.CACHE_MEDIA_EXTENSIONS = void 0;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
exports.CACHE_MEDIA_EXTENSIONS = new Set(['.mp3', '.flac', '.m4a', '.ogg', '.wav', '.ape', '.aac', '.opus', '.wma', '.alac', '.aiff', '.aif', '.lrc']);
// Async filesystem traversal keeps large cache trees off the server's synchronous hot path.
const collectCacheMediaAsync = async (directory) => {
    const files = [];
    const walk = async (dir) => {
        try {
            if ((await fs_1.default.promises.lstat(dir)).isSymbolicLink())
                return;
            for (const entry of await fs_1.default.promises.readdir(dir, { withFileTypes: true })) {
                const fullPath = path_1.default.join(dir, entry.name);
                if (entry.isDirectory())
                    await walk(fullPath);
                else if (entry.isFile() && exports.CACHE_MEDIA_EXTENSIONS.has(path_1.default.extname(entry.name).toLowerCase())) {
                    try {
                        const stat = await fs_1.default.promises.lstat(fullPath);
                        if (stat.isFile())
                            files.push({ path: fullPath, size: stat.size, used: Math.max(stat.atimeMs, stat.mtimeMs), mtime: stat.mtimeMs, ino: stat.ino });
                    }
                    catch (error) {
                        if (!['ENOENT', 'ENOTDIR'].includes(error.code))
                            throw error;
                    }
                }
            }
        }
        catch (error) {
            if (!['ENOENT', 'ENOTDIR'].includes(error.code))
                throw error;
        }
    };
    await walk(directory);
    return files;
};
exports.collectCacheMediaAsync = collectCacheMediaAsync;
// A transfer owns its audio/lyric group until completion, followed by a short handoff window.
class CacheUsageGuard {
    now;
    targets = new Map();
    constructor(now = Date.now) {
        this.now = now;
    }
    acquire(file) {
        const key = path_1.default.resolve(file).slice(0, -path_1.default.extname(file).length);
        const state = this.targets.get(key) || { active: 0, until: 0 };
        state.active++;
        this.targets.set(key, state);
        let released = false;
        return () => {
            if (released)
                return;
            released = true;
            state.active--;
            state.until = this.now() + 30000;
            setTimeout(() => {
                if (this.targets.get(key) === state && !state.active && state.until <= this.now())
                    this.targets.delete(key);
            }, 31000).unref();
        };
    }
    protects(file) {
        const resolved = path_1.default.resolve(file).slice(0, -path_1.default.extname(file).length);
        let protectedFile = false;
        for (const [target, state] of this.targets) {
            if (!state.active && state.until <= this.now()) {
                this.targets.delete(target);
                continue;
            }
            if (resolved === target)
                protectedFile = true;
        }
        return protectedFile;
    }
}
exports.CacheUsageGuard = CacheUsageGuard;
const cleanupCacheDirectory = async (directory, options) => {
    const files = await (0, exports.collectCacheMediaAsync)(directory);
    const groups = new Map();
    for (const file of files) {
        const key = file.path.slice(0, -path_1.default.extname(file.path).length);
        const group = groups.get(key) || { files: [], used: 0 };
        group.files.push(file);
        group.used = Math.max(group.used, file.used);
        groups.set(key, group);
    }
    let totalSize = files.reduce((sum, file) => sum + file.size, 0);
    const overLimit = options.limitBytes !== undefined && totalSize > options.limitBytes;
    const target = overLimit ? options.limitBytes * 0.95 : Infinity;
    const now = options.now ?? Date.now();
    let deletedCount = 0;
    let batch = 0;
    let protectedPaths = options.protectedPaths;
    for (const { files: group, used } of [...groups.values()].sort((a, b) => a.used - b.used)) {
        if (batch++ % 32 === 0) {
            await new Promise(resolve => setImmediate(resolve));
            protectedPaths = options.refreshProtectedPaths?.() ?? protectedPaths;
        }
        if (options.shouldStop?.())
            break;
        const expired = !!options.retentionMs && now - used > options.retentionMs;
        if (!expired && !(overLimit && totalSize > target))
            continue;
        if (group.some(file => protectedPaths.has(path_1.default.resolve(file.path)) || options.isProtected?.(file.path)))
            continue;
        // Each small deletion group is synchronous: no backup/download can start between protection and unlink.
        const current = group.map(file => {
            try {
                return fs_1.default.lstatSync(file.path);
            }
            catch {
                return undefined;
            }
        });
        if (group.some((file, i) => {
            const stat = current[i];
            return !stat?.isFile() || stat.ino !== file.ino || stat.size !== file.size || stat.mtimeMs !== file.mtime ||
                (!(overLimit && totalSize > target) && now - Math.max(stat.atimeMs, stat.mtimeMs) <= options.retentionMs);
        }))
            continue;
        for (const file of group.sort((a, b) => Number(path_1.default.extname(a.path).toLowerCase() === '.lrc') - Number(path_1.default.extname(b.path).toLowerCase() === '.lrc'))) {
            try {
                fs_1.default.unlinkSync(file.path);
            }
            catch {
                break;
            }
            totalSize -= file.size;
            deletedCount++;
            options.onDeleted(file.path);
        }
    }
    return { totalSize, deletedCount };
};
exports.cleanupCacheDirectory = cleanupCacheDirectory;
