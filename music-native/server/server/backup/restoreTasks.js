"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRestoreTaskManager = createRestoreTaskManager;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const backupFiles_1 = require("../../utils/backupFiles.js");
const backupPolicy_1 = require("../../utils/backupPolicy.js");
function createRestoreTaskManager(namespace) {
    if (!/^[a-z-]+$/.test(namespace))
        throw new Error('恢复任务命名空间无效');
    const controllers = new Map();
    const pendingTasks = new Set();
    const root = () => node_path_1.default.join(global.lx.dataPath, 'backups', namespace);
    function hasInterruptedRestore(dataPath) {
        const base = node_path_1.default.join(dataPath, 'backups', namespace);
        if (!node_fs_1.default.existsSync(base))
            return false;
        return node_fs_1.default.readdirSync(base).filter(id => /^[0-9a-f-]{36}$/.test(id)).some(id => {
            try {
                return ['committing', 'recovery-required'].includes(JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.join(base, id, 'task.json'), 'utf8')).state);
            }
            catch {
                return false;
            }
        });
    }
    const directory = (id) => {
        if (!/^[0-9a-f-]{36}$/.test(id))
            throw new Error('恢复任务 ID 无效');
        const dir = node_path_1.default.join(root(), id);
        if (node_fs_1.default.existsSync(dir) && node_fs_1.default.lstatSync(dir).isSymbolicLink())
            throw new Error('任务目录不能为符号链接');
        return dir;
    };
    const save = (task) => {
        const dir = directory(task.id);
        node_fs_1.default.mkdirSync(dir, { recursive: true });
        task.updatedAt = Date.now();
        const file = node_path_1.default.join(dir, 'task.json'), tmp = file + '.tmp';
        node_fs_1.default.writeFileSync(tmp, JSON.stringify(task, null, 2), { mode: 0o600 });
        node_fs_1.default.renameSync(tmp, file);
    };
    function readRestoreTask(id) {
        const task = JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.join(directory(id), 'task.json'), 'utf8'));
        if (task.id !== id || !Array.isArray(task.files))
            throw new Error('恢复任务记录无效');
        if (task.state === 'pending' && !pendingTasks.has(id)) {
            task.state = 'interrupted';
            save(task);
        }
        if (!controllers.has(id) && ['downloading', 'ready'].includes(task.state)) {
            task.state = 'interrupted';
            save(task);
        }
        if (!controllers.has(id) && task.state === 'committing') {
            task.state = 'recovery-required';
            save(task);
        }
        return task;
    }
    function listRestoreTasks() {
        if (!node_fs_1.default.existsSync(root()))
            return [];
        return node_fs_1.default.readdirSync(root()).filter(id => /^[0-9a-f-]{36}$/.test(id)).map(id => {
            try {
                const task = readRestoreTask(id);
                return { id, state: task.state, createdAt: task.createdAt, updatedAt: task.updatedAt, source: task.source, total: task.files.filter(f => f.action !== 'skip').length, downloaded: task.downloaded.length, applied: Object.keys(task.installed).length, bytes: task.bytes, errors: task.errors, canRollback: task.keepCopies && Object.keys(task.installed).length > 0 };
            }
            catch {
                return null;
            }
        }).filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
    }
    function cancelRestoreTask(id) {
        const controller = controllers.get(id);
        if (!controller) {
            const task = readRestoreTask(id);
            if (task.state !== 'pending')
                throw new Error('任务未在运行');
            task.state = 'cancelled';
            pendingTasks.delete(id);
            save(task);
            return;
        }
        controller.abort(new Error('用户取消恢复'));
    }
    function createPendingRestoreTask(options) {
        const task = { id: node_crypto_1.default.randomUUID(), state: 'pending', createdAt: Date.now(), updatedAt: Date.now(), source: '', options, files: [], downloaded: [], installed: {}, errors: [], keepCopies: options.backupBeforeRestore !== false, bytes: 0 };
        save(task);
        pendingTasks.add(task.id);
        return task.id;
    }
    function failRestoreTask(id, error) {
        pendingTasks.delete(id);
        const task = readRestoreTask(id);
        if (['completed', 'recovery-required', 'cancelled'].includes(task.state))
            return;
        task.state = 'failed';
        task.errors.push(error instanceof Error ? error.message : String(error));
        save(task);
    }
    function validateTargets(task) {
        const context = { dataPath: global.lx.dataPath, configPath: global.lx.configPath, config: global.lx.config };
        for (const file of task.files)
            if (node_path_1.default.resolve((0, backupPolicy_1.backupLocalPath)(file.relative, context)) !== node_path_1.default.resolve(file.local))
                throw new Error('恢复目标配置已变化，请重新预览');
    }
    function rollback(task) {
        validateTargets(task);
        const applied = task.files.filter(file => task.installed[file.relative]);
        // Validate every destination before changing anything. Never erase subsequent user edits.
        for (const file of applied) {
            if (!node_fs_1.default.existsSync(file.local) || (0, backupFiles_1.hashBackupFile)(file.local) !== task.installed[file.relative])
                throw new Error('恢复后文件已变化，不能自动回退：' + file.relative);
            if (file.version !== 'missing' && !node_fs_1.default.existsSync(node_path_1.default.join(directory(task.id), 'files', file.relative)))
                throw new Error('恢复前副本已不存在');
        }
        task.state = 'recovery-required';
        save(task);
        for (const file of applied.reverse()) {
            if (file.version === 'missing')
                node_fs_1.default.unlinkSync(file.local);
            else {
                const temp = file.local + '.' + node_crypto_1.default.randomUUID() + '.oltmp';
                node_fs_1.default.copyFileSync(node_path_1.default.join(directory(task.id), 'files', file.relative), temp);
                node_fs_1.default.renameSync(temp, file.local);
            }
            delete task.installed[file.relative];
            save(task);
        }
        task.installed = {};
        task.state = 'rolled-back';
        save(task);
    }
    function rollbackRestoreTask(id) {
        if ((0, backupPolicy_1.isCloudRestoreActive)() || (0, backupPolicy_1.isCloudBackupRunning)())
            throw new Error('请等待当前备份、校验或恢复完成');
        if (controllers.size)
            throw new Error('请先等待当前恢复结束');
        const task = readRestoreTask(id);
        if (!task.keepCopies && task.state !== 'recovery-required')
            throw new Error('此任务未保留恢复前副本');
        if (task.state === 'recovery-required') {
            // A crash can occur between replacing a file and writing its journal entry.
            for (const file of task.files) {
                const staged = node_path_1.default.join(directory(id), 'stage', file.relative);
                if (!task.installed[file.relative] && file.action !== 'skip' && node_fs_1.default.existsSync(staged) && node_fs_1.default.existsSync(file.local) && (0, backupFiles_1.hashBackupFile)(file.local) === (0, backupFiles_1.hashBackupFile)(staged) && (0, backupFiles_1.backupFileVersion)(file.local) !== file.version)
                    task.installed[file.relative] = (0, backupFiles_1.hashBackupFile)(staged);
            }
        }
        if (global.lx.pauseForRestore) {
            global.lx.restoreMaintenance = true;
            global.lx.pauseForRestore();
        }
        rollback(task);
        return { restartRequired: true };
    }
    function deleteRestoreTask(id) {
        const task = readRestoreTask(id);
        if (controllers.has(id) || ['committing', 'recovery-required'].includes(task.state))
            throw new Error('任务仍在运行或等待故障恢复，不能删除');
        const dir = directory(id);
        if (node_path_1.default.dirname(dir) !== root())
            throw new Error('任务目录无效');
        node_fs_1.default.rmSync(dir, { recursive: true, force: true });
    }
    /** Downloads are restartable at file boundaries; local files are touched only after all downloads pass. */
    async function executeRestoreTransaction(input) {
        let task;
        if (input.resumeId) {
            task = readRestoreTask(input.resumeId);
            if (!['pending', 'failed', 'cancelled', 'interrupted', 'rolled-back'].includes(task.state))
                throw new Error('任务不可继续；中断的提交需先回退');
            if (task.state !== 'pending' && task.files.length && (task.source !== input.source || JSON.stringify(task.files.map(f => [f.relative, f.remote, f.size, f.hash])) !== JSON.stringify(input.files.map(f => [f.relative, f.remote, f.size, f.hash]))))
                throw new Error('备份内容已变化，不能继续旧任务');
            task.source = input.source;
            task.files = input.files;
            task.options = input.options;
            task.errors = [];
            task.installed = {};
            task.keepCopies = input.keepCopies;
        }
        else {
            task = { id: node_crypto_1.default.randomUUID(), state: 'downloading', createdAt: Date.now(), updatedAt: Date.now(), source: input.source, options: input.options, files: input.files, downloaded: [], installed: {}, errors: [], keepCopies: input.keepCopies, bytes: 0 };
        }
        validateTargets(task);
        const controller = new AbortController();
        controllers.set(task.id, controller);
        pendingTasks.delete(task.id);
        task.state = 'downloading';
        save(task);
        let applied = false;
        try {
            for (const file of task.files) {
                if (file.action === 'skip')
                    continue;
                controller.signal.throwIfAborted();
                const target = node_path_1.default.join(directory(task.id), 'stage', file.relative);
                task.downloadedHashes ??= {};
                const expectedHash = file.hash || task.downloadedHashes[file.relative];
                const reusable = task.downloaded.includes(file.relative) && !!expectedHash && node_fs_1.default.existsSync(target) && node_fs_1.default.statSync(target).size === file.size && (0, backupFiles_1.hashBackupFile)(target) === expectedHash;
                if (!reusable) {
                    node_fs_1.default.mkdirSync(node_path_1.default.dirname(target), { recursive: true });
                    await input.download(file, target, controller.signal);
                }
                task.downloadedHashes[file.relative] = (0, backupFiles_1.hashBackupFile)(target);
                if (!task.downloaded.includes(file.relative))
                    task.downloaded.push(file.relative);
                task.bytes = task.files.filter(f => task.downloaded.includes(f.relative)).reduce((n, f) => n + f.size, 0);
                save(task);
            }
            controller.signal.throwIfAborted();
            if (!task.files.some(file => file.action !== 'skip')) {
                task.state = 'completed';
                save(task);
                return { taskId: task.id, restored: 0, backupDir: '', errors: [] };
            }
            task.state = 'ready';
            save(task);
            for (const file of task.files.filter(f => f.action !== 'skip'))
                if ((0, backupFiles_1.backupFileVersion)(file.local) !== file.version)
                    throw new Error('本地数据在下载期间发生变化，未替换任何文件：' + file.relative);
            // No await from this point through commit/rollback: other JS writers cannot interleave.
            if (global.lx.pauseForRestore) {
                global.lx.restoreMaintenance = true;
                global.lx.pauseForRestore();
            }
            for (const file of task.files.filter(f => f.action !== 'skip')) {
                if (file.version !== 'missing') {
                    const original = node_path_1.default.join(directory(task.id), 'files', file.relative);
                    node_fs_1.default.mkdirSync(node_path_1.default.dirname(original), { recursive: true });
                    node_fs_1.default.copyFileSync(file.local, original);
                }
                if (file.action === 'merge')
                    input.merge(file, node_path_1.default.join(directory(task.id), 'stage', file.relative));
            }
            node_fs_1.default.writeFileSync(node_path_1.default.join(directory(task.id), 'manifest.json'), JSON.stringify({ createdAt: task.createdAt, source: task.source, files: task.files.filter(f => f.action !== 'skip' && f.version !== 'missing').map(f => ({ path: f.relative, local: f.local })) }, null, 2));
            task.state = 'committing';
            save(task);
            for (const file of task.files.filter(f => f.action !== 'skip')) {
                if ((0, backupFiles_1.backupFileVersion)(file.local) !== file.version)
                    throw new Error('提交期间本地文件已变化：' + file.relative);
                node_fs_1.default.mkdirSync(node_path_1.default.dirname(file.local), { recursive: true });
                const temp = file.local + '.' + node_crypto_1.default.randomUUID() + '.oltmp';
                const staged = node_path_1.default.join(directory(task.id), 'stage', file.relative);
                const hash = (0, backupFiles_1.hashBackupFile)(staged);
                try {
                    node_fs_1.default.copyFileSync(staged, temp);
                    node_fs_1.default.renameSync(temp, file.local);
                }
                finally {
                    node_fs_1.default.rmSync(temp, { force: true });
                }
                task.installed[file.relative] = hash;
                applied = true;
                save(task);
            }
            task.state = 'completed';
            save(task);
            if (!task.keepCopies)
                node_fs_1.default.rmSync(node_path_1.default.join(directory(task.id), 'files'), { recursive: true, force: true });
            return { taskId: task.id, restored: Object.keys(task.installed).length, backupDir: task.keepCopies ? directory(task.id) : '', errors: [] };
        }
        catch (error) {
            task.errors.push(error?.message || String(error));
            if (applied) {
                try {
                    rollback(task);
                }
                catch (e) {
                    task.errors.push('自动回退失败：' + e.message);
                    task.state = 'recovery-required';
                    save(task);
                    return { taskId: task.id, restored: Object.keys(task.installed).length, backupDir: directory(task.id), errors: task.errors };
                }
            }
            task.state = controller.signal.aborted ? 'cancelled' : 'failed';
            save(task);
            return { taskId: task.id, restored: 0, backupDir: directory(task.id), errors: task.errors };
        }
        finally {
            controllers.delete(task.id);
        }
    }
    return { hasInterruptedRestore, readRestoreTask, listRestoreTasks, cancelRestoreTask, createPendingRestoreTask, failRestoreTask, rollbackRestoreTask, deleteRestoreTask, executeRestoreTransaction };
}
