"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebdavRecovery = void 0;
exports.checkedBackupPath = checkedBackupPath;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const unzipper_1 = require("unzipper");
const promises_1 = require("node:stream/promises");
const backupPolicy_1 = require("./backupPolicy");
const backupFiles_1 = require("./backupFiles");
const webdavTransfer_1 = require("./webdavTransfer");
const webdavState_1 = require("./webdavState");
const webdavRestoreTasks_1 = require("../server/backup/webdavRestoreTasks.js");
const restoreDependencies_1 = require("../server/backup/restoreDependencies.js");
function checkedBackupPath(base, input) {
    const name = node_path_1.default.posix.basename(input);
    if (!/^lx-sync-backup-[a-zA-Z0-9T.-]+\.zip$/.test(name) || (input !== name && input !== base + '/' + name))
        throw new Error('备份文件必须位于配置的 ZIP 目录内');
    return base + '/' + name;
}
class WebdavRecovery {
    plans = new Map();
    discard(token) {
        const plan = this.plans.get(token);
        if (!plan)
            return;
        if (plan.zip)
            node_fs_1.default.rmSync(plan.zip, { force: true });
        this.plans.delete(token);
    }
    directory(dataPath) { const dir = node_path_1.default.join(dataPath, 'runtime', 'webdav-preview'); node_fs_1.default.mkdirSync(dir, { recursive: true }); return dir; }
    cleanup() {
        for (const [id, plan] of this.plans)
            if (plan.expires < Date.now()) {
                if (plan.zip)
                    node_fs_1.default.rmSync(plan.zip, { force: true });
                this.plans.delete(id);
            }
    }
    file(context, relative, remote, size, strategy, hash) {
        if (!Number.isSafeInteger(size) || size < 0)
            throw new Error('备份文件大小无效：' + relative);
        const local = (0, backupPolicy_1.backupLocalPath)(relative, context), version = (0, backupFiles_1.backupFileVersion)(local);
        return { relative, local, remote, size, hash, version, action: version === 'missing' ? 'add' : strategy === 'missing' ? 'skip' : 'overwrite' };
    }
    async prepare(context, options = {}, localZip) {
        this.cleanup();
        if (options.strategy && !['missing', 'overwrite'].includes(options.strategy))
            throw new Error('恢复覆盖方式无效');
        if (options.mode && !['auto', 'files', 'zip'].includes(options.mode))
            throw new Error('恢复来源无效');
        const token = node_crypto_1.default.randomUUID(), strategy = options.strategy || 'overwrite';
        const plan = { token, expires: Date.now() + 15 * 60_000, identity: context.identity, files: [], etags: {}, options: { ...options, strategy }, warnings: [] };
        let items = [], mode = localZip ? 'zip' : options.mode || 'auto';
        if (mode !== 'zip') {
            try {
                items = await context.client.getDirectoryContents(context.syncPath + '/', { deep: true, signal: AbortSignal.timeout(30_000) });
            }
            catch (error) {
                if (mode !== 'auto' || Number(error.status || error.response?.status) !== 404)
                    throw error;
            }
            const prefix = context.syncPath + '/';
            items = items.filter(item => item.type === 'file' && item.filename.startsWith(prefix));
            if (mode === 'auto')
                mode = items.some(item => { const type = (0, backupPolicy_1.backupType)(item.filename.slice(prefix.length)); return type && context.types.includes(type); }) ? 'files' : 'zip';
        }
        try {
            if (mode === 'files') {
                const manifest = items.find(item => item.filename === context.syncPath + '/' + webdavState_1.webdavManifestName);
                let versions = {};
                if (manifest) {
                    if (manifest.size > 16 * 1024 * 1024)
                        throw new Error('备份清单过大');
                    const temp = node_path_1.default.join(this.directory(context.dataPath), token + '.json');
                    try {
                        await (0, webdavTransfer_1.downloadWebdavFile)(context.client, manifest.filename, temp, Number(manifest.size));
                        versions = (0, webdavState_1.parseWebdavManifest)(JSON.parse(node_fs_1.default.readFileSync(temp, 'utf8')));
                    }
                    finally {
                        node_fs_1.default.rmSync(temp, { force: true });
                    }
                }
                else
                    plan.warnings.push('旧增量备份没有 SHA-256 清单，仅核对下载大小。');
                for (const item of items) {
                    const relative = item.filename.slice((context.syncPath + '/').length), type = (0, backupPolicy_1.backupType)(relative);
                    if (!type || !context.types.includes(type))
                        continue;
                    const version = versions[relative];
                    if (manifest && !version && !plan.warnings.includes('部分旧云端文件没有 SHA-256 记录，仅核对下载大小。'))
                        plan.warnings.push('部分旧云端文件没有 SHA-256 记录，仅核对下载大小。');
                    if (version && version.size !== Number(item.size))
                        throw new Error('云端大小与备份清单不一致：' + relative);
                    plan.files.push(this.file(context, relative, item.filename, Number(item.size), strategy, version?.hash));
                    if (item.etag)
                        plan.etags[relative] = item.etag;
                }
                if (manifest)
                    this.checkCoverage(versions, plan.files, context.types);
            }
            else {
                let zip = localZip;
                if (!zip) {
                    let remote = options.targetFilename ? checkedBackupPath(context.backupPath, options.targetFilename) : '';
                    if (!remote) {
                        const backups = await context.client.getDirectoryContents(context.backupPath + '/', { signal: AbortSignal.timeout(30_000) });
                        const candidates = backups.filter((item) => item.type === 'file' && /^lx-sync-backup-[a-zA-Z0-9T.-]+\.zip$/.test(item.basename)).sort((a, b) => Date.parse(b.lastmod || '') - Date.parse(a.lastmod || '') || b.basename.localeCompare(a.basename));
                        if (!candidates.length)
                            throw new Error('云端没有 ZIP 备份');
                        remote = checkedBackupPath(context.backupPath, candidates[0].filename);
                    }
                    const info = await context.client.stat(remote, { signal: AbortSignal.timeout(30_000) });
                    zip = node_path_1.default.join(this.directory(context.dataPath), token + '.zip');
                    plan.zip = zip;
                    await (0, webdavTransfer_1.downloadWebdavFile)(context.client, remote, zip, Number(info.size), undefined, info.etag);
                    plan.options.targetFilename = remote;
                }
                else {
                    // Own the uploaded ZIP for the lifetime of the plan, independently of the HTTP temp file.
                    const owned = node_path_1.default.join(this.directory(context.dataPath), token + '.zip');
                    node_fs_1.default.copyFileSync(zip, owned);
                    zip = owned;
                    plan.zip = owned;
                }
                const archive = await unzipper_1.Open.file(zip);
                const manifest = archive.files.find(entry => entry.path === webdavState_1.webdavManifestName);
                let versions = {};
                if (manifest) {
                    if (manifest.uncompressedSize > 16 * 1024 * 1024)
                        throw new Error('ZIP 清单过大');
                    versions = (0, webdavState_1.parseWebdavManifest)(JSON.parse((await manifest.buffer()).toString('utf8')));
                }
                else
                    plan.warnings.push('旧 ZIP 没有 SHA-256 清单，将检查解压大小。');
                const seen = new Set();
                for (const entry of archive.files) {
                    if (entry.path.split(/[\\/]/).some(segment => segment === '..') || node_path_1.default.posix.isAbsolute(entry.path))
                        throw new Error('ZIP 路径越界');
                    if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000)
                        throw new Error('ZIP 不允许符号链接');
                    if (entry.type !== 'File')
                        continue;
                    const relative = entry.path.replace(/\\/g, '/'), type = (0, backupPolicy_1.backupType)(relative);
                    if (!type || !context.types.includes(type))
                        continue;
                    const file = this.file(context, relative, entry.path, entry.uncompressedSize, strategy, versions[relative]?.hash);
                    const canonical = process.platform === 'win32' ? file.local.toLowerCase() : file.local;
                    if (seen.has(canonical))
                        throw new Error('ZIP 包含重复恢复目标：' + relative);
                    seen.add(canonical);
                    if (manifest && (!versions[relative] || versions[relative].size !== entry.uncompressedSize))
                        throw new Error('ZIP 文件与清单不一致：' + relative);
                    plan.files.push(file);
                }
                if (manifest)
                    this.checkCoverage(versions, plan.files, context.types);
            }
            if (!plan.files.length)
                throw new Error('备份中没有当前所选类型的文件');
            if (strategy === 'missing')
                (0, restoreDependencies_1.markRestoreDependencies)(plan.files);
            this.plans.set(token, plan);
            const timer = setTimeout(() => { try {
                this.discard(token);
            }
            catch { /* Cleanup can be retried by the next preview. */ } }, 15 * 60_000);
            timer.unref();
            return this.summary(plan, context.types);
        }
        catch (error) {
            if (plan.zip)
                node_fs_1.default.rmSync(plan.zip, { force: true });
            throw error;
        }
    }
    checkCoverage(versions, files, types) {
        const present = new Set(files.map(file => file.relative));
        for (const relative of Object.keys(versions)) {
            const type = (0, backupPolicy_1.backupType)(relative);
            if (type && types.includes(type) && !present.has(relative))
                throw new Error('备份清单中的文件缺失：' + relative);
        }
    }
    summary(plan, types) {
        return { token: plan.token, types, source: plan.zip ? 'zip' : 'files', total: plan.files.length, added: plan.files.filter(f => f.action === 'add').length, overwritten: plan.files.filter(f => f.action === 'overwrite').length, merged: plan.files.filter(f => f.action === 'merge').length, skipped: plan.files.filter(f => f.action === 'skip').length, bytes: plan.files.filter(f => f.action !== 'skip').reduce((n, f) => n + f.size, 0), warnings: plan.warnings, files: plan.files.map(f => ({ path: f.relative, size: f.size, action: f.action })) };
    }
    async execute(context, token) {
        const plan = this.plans.get(token);
        if (!plan || plan.expires < Date.now() || plan.identity !== context.identity)
            throw new Error('预览过期或配置已变化，请重新预览');
        for (const file of plan.files)
            if ((0, backupFiles_1.backupFileVersion)(file.local) !== file.version)
                throw new Error('预览后本地文件已变化，请重新预览：' + file.relative);
        this.plans.delete(token);
        try {
            const archive = plan.zip ? await unzipper_1.Open.file(plan.zip) : null;
            return await (0, webdavRestoreTasks_1.executeRestoreTransaction)({ files: plan.files, source: 'webdav:' + context.identity, options: plan.options, keepCopies: plan.options.keepCopies !== false,
                download: async (file, target, signal) => {
                    if (archive) {
                        const entry = archive.files.find(entry => entry.path === file.remote);
                        await (0, promises_1.pipeline)(entry.stream(), node_fs_1.default.createWriteStream(target), { signal });
                    }
                    else
                        await (0, webdavTransfer_1.downloadWebdavFile)(context.client, file.remote, target, file.size, signal, plan.etags[file.relative]);
                    if (node_fs_1.default.statSync(target).size !== file.size)
                        throw new Error('恢复文件大小不一致：' + file.relative);
                    if (file.hash && (0, backupFiles_1.hashBackupFile)(target) !== file.hash)
                        throw new Error('恢复文件 SHA-256 不一致：' + file.relative);
                }, merge: (file, staged) => (0, restoreDependencies_1.mergeRestoreDependency)(file, staged, plan.files),
            });
        }
        finally {
            if (plan.zip)
                node_fs_1.default.rmSync(plan.zip, { force: true });
        }
    }
}
exports.WebdavRecovery = WebdavRecovery;
