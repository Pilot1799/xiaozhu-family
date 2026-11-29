"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.metadataBaseline = void 0;
exports.metadataObservations = metadataObservations;
exports.recordRemoteObservation = recordRemoteObservation;
exports.metadataStatus = metadataStatus;
exports.cancelMetadata = cancelMetadata;
exports.startMetadata = startMetadata;
const promises_1 = require("node:timers/promises");
const openlistErrors_1 = require("./openlistErrors");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const openlistClient_1 = require("./openlistClient");
let controller;
let cachedFile = '', cachedStore;
let lastWrite = 0;
let saveTimer;
const location = () => node_path_1.default.join(global.lx.dataPath, 'runtime', 'openlist-metadata.json');
const key = (source, remote, side) => node_crypto_1.default.createHash('sha256').update(JSON.stringify([source, remote, side])).digest('hex');
const metadataBaseline = (row) => JSON.stringify([row.size, row.local_hash, row.remote_mtime]);
exports.metadataBaseline = metadataBaseline;
function read() {
    const file = location();
    if (cachedFile === file && cachedStore)
        return cachedStore;
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
    }
    cachedFile = file;
    cachedStore = undefined;
    lastWrite = 0;
    try {
        cachedStore = JSON.parse(node_fs_1.default.readFileSync(file, 'utf8'));
    }
    catch (error) {
        if (error.code === 'ENOENT')
            cachedStore = { observations: {} };
        else
            throw error;
    }
    return cachedStore;
}
function write(store, force = false) {
    cachedStore = store;
    if (!force && Date.now() - lastWrite < 500) {
        if (!saveTimer)
            saveTimer = setTimeout(() => { saveTimer = undefined; if (cachedFile !== location())
                return; try {
                write(store, true);
            }
            catch (error) {
                console.error('[OpenList] 保存检查结果失败', error);
            } }, 500);
        saveTimer?.unref();
        return;
    }
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
    }
    const file = location();
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(file), { recursive: true });
    node_fs_1.default.writeFileSync(file + '.tmp', JSON.stringify(store), { mode: 0o600 });
    node_fs_1.default.renameSync(file + '.tmp', file);
    lastWrite = Date.now();
}
function metadataObservations(source) {
    const store = read();
    return (remote, side = 'remote') => store.observations[key(source, remote, side)];
}
function recordRemoteObservation(source, row, info, error) {
    const store = read(), id = key(source, row.remote_path, 'remote'), baseline = (0, exports.metadataBaseline)(row);
    const modified = info?.modified ? new Date(info.modified).getTime() : NaN;
    const state = error ? error instanceof openlistClient_1.OpenListNotFoundError ? 'missing' : 'error'
        : info?.size == null ? 'unknown' : info.size !== row.size || Number.isFinite(modified) && row.remote_mtime != null && modified !== row.remote_mtime ? 'changed' : 'same';
    const previous = store.observations[id], checkedAt = Date.now();
    const changedAt = previous?.baseline === baseline && previous.changedAt ? previous.changedAt
        : ['changed', 'missing'].includes(state) ? checkedAt : undefined;
    store.observations[id] = { state, checkedAt, changedAt, baseline, error: error ? String(error.message || error) : undefined };
    write(store);
}
function metadataStatus(source) {
    const job = read().job;
    return { job: job?.source === source ? { ...job, state: ['running', 'paused'].includes(job.state) && !controller ? 'interrupted' : job.state } : null };
}
function cancelMetadata() { if (!controller)
    throw new Error('没有正在执行的文件检查'); controller.abort(); }
function startMetadata(source, rows, target, client, ready) {
    if (controller)
        throw new Error('已有文件检查正在执行');
    if (!['local', 'remote', 'both'].includes(target))
        throw new Error('检查位置无效');
    if (target !== 'local' && !client)
        throw new Error('请先启用并保存 OpenList 连接');
    if (!rows.length)
        throw new Error('没有需要检查的记录');
    const abort = controller = new AbortController();
    const job = { id: node_crypto_1.default.randomUUID(), source, target, state: 'running', total: rows.length, done: 0, failed: 0, startedAt: Date.now() };
    try {
        const initial = read();
        initial.job = job;
        write(initial, true);
    }
    catch (error) {
        controller = undefined;
        throw error;
    }
    void (async () => {
        try {
            for (const row of rows) {
                if (target !== 'local' && ready) {
                    while (!abort.signal.aborted && !await ready()) {
                        job.state = 'paused';
                        const store = read();
                        store.job = job;
                        write(store);
                        try {
                            await (0, promises_1.setTimeout)(1000, undefined, { signal: abort.signal });
                        }
                        catch {
                            break;
                        }
                    }
                    job.state = 'running';
                }
                if (abort.signal.aborted)
                    break;
                let failed = false;
                if (target !== 'remote') {
                    let state = 'missing', error;
                    try {
                        const stat = await node_fs_1.default.promises.stat(row.local_path);
                        state = !stat.isFile() ? 'missing' : row.local_mtime == null ? 'untracked' : stat.size !== row.size || stat.mtimeMs !== row.local_mtime ? 'changed' : 'same';
                    }
                    catch (e) {
                        if (!['ENOENT', 'ENOTDIR'].includes(e.code)) {
                            state = 'error';
                            error = e.message;
                            failed = true;
                        }
                    }
                    if (state === 'missing')
                        failed = true;
                    const store = read();
                    store.observations[key(source, row.remote_path, 'local')] = { state, error, checkedAt: Date.now(), baseline: (0, exports.metadataBaseline)(row) };
                    write(store);
                }
                if (target !== 'local' && !abort.signal.aborted) {
                    while (!abort.signal.aborted) {
                        try {
                            const info = await client.getFileInfo(row.remote_path, AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]));
                            recordRemoteObservation(source, row, info);
                            break;
                        }
                        catch (error) {
                            if (abort.signal.aborted)
                                break;
                            if (!ready || !(0, openlistErrors_1.openlistError)(error).connection) {
                                failed = true;
                                recordRemoteObservation(source, row, undefined, error);
                                break;
                            }
                            // Retry the same row after recovery. Connection outages do not become file errors.
                            job.state = 'paused';
                            const store = read();
                            store.job = job;
                            write(store);
                            let recovered = false;
                            do {
                                recovered = await ready();
                                if (!recovered)
                                    try {
                                        await (0, promises_1.setTimeout)(1000, undefined, { signal: abort.signal });
                                    }
                                    catch {
                                        break;
                                    }
                            } while (!abort.signal.aborted && !recovered);
                            job.state = 'running';
                        }
                    }
                    if (abort.signal.aborted)
                        break;
                }
                job.done++;
                if (failed)
                    job.failed++;
                const store = read();
                store.job = job;
                write(store);
            }
            job.state = abort.signal.aborted ? 'cancelled' : 'completed';
        }
        catch {
            job.state = 'failed';
        }
        finally {
            job.finishedAt = Date.now();
            try {
                const store = read();
                store.job = job;
                write(store, true);
            }
            finally {
                controller = undefined;
            }
        }
    })().catch(error => console.error('[OpenList] 文件检查状态保存失败', error));
    return { job };
}
