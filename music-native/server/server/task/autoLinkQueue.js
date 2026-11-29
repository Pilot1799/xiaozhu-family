"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AutoLinkQueue = exports.seconds = exports.isUnlinked = exports.itemKey = exports.DEFAULT_CONCURRENCY = exports.SOURCES = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
exports.SOURCES = ['tx', 'wy', 'kg', 'kw', 'mg'];
exports.DEFAULT_CONCURRENCY = 2;
const MAX_CONCURRENCY = 4;
const ACTIVE_STATES = ['waiting', 'identifying', 'searching', 'linking'];
const itemKey = (item) => JSON.stringify([item.folder, item.filename]);
exports.itemKey = itemKey;
const isUnlinked = (item) => !item.source || ['unknown', 'local'].includes(item.source) || String(item.songmid || '').includes(' - ') || !item.name || item.name === '未知歌曲';
exports.isUnlinked = isUnlinked;
const seconds = (value) => {
    const parts = String(value || '').split(':').map(Number);
    return parts.every(n => Number.isFinite(n) && n >= 0) ? parts.reduce((n, v) => n * 60 + v, 0) : 0;
};
exports.seconds = seconds;
// Only the latest task per account is retained; no auth credentials are stored.
class AutoLinkQueue {
    tasks = new Map();
    starting = new Set();
    runtimeDir;
    deps;
    constructor(runtimeDir, deps) {
        this.runtimeDir = runtimeDir;
        this.deps = deps;
    }
    file(user) {
        return node_path_1.default.join(this.runtimeDir(), 'auto-link', node_crypto_1.default.createHash('sha256').update(user).digest('hex') + '.json');
    }
    save(user, task) {
        task.updatedAt = Date.now();
        const file = this.file(user);
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(file), { recursive: true });
        node_fs_1.default.writeFileSync(file + '.tmp', JSON.stringify(task), 'utf8');
        node_fs_1.default.renameSync(file + '.tmp', file);
    }
    get(user) {
        if (!this.tasks.has(user) && node_fs_1.default.existsSync(this.file(user))) {
            const task = JSON.parse(node_fs_1.default.readFileSync(this.file(user), 'utf8'));
            task.concurrency ||= exports.DEFAULT_CONCURRENCY;
            task.results.forEach(row => { row.key ||= (0, exports.itemKey)(row); });
            if (['running', 'cancelling'].includes(task.status)) {
                task.status = 'interrupted';
                task.current = '';
                task.error = '服务已重启，任务中断。请重新选择剩余未链接歌曲。';
                task.results.forEach(row => {
                    if (ACTIVE_STATES.includes(row.status)) {
                        row.status = 'interrupted';
                        row.message = '服务重启，处理已中断';
                    }
                });
                this.save(user, task);
            }
            this.tasks.set(user, task);
        }
        return this.tasks.get(user);
    }
    status(user, offset = 0, limit = 200) {
        const task = this.get(user);
        if (!task)
            return { status: 'idle', results: [], nextOffset: 0, resultTotal: 0 };
        const start = Number.isFinite(offset) ? Math.min(task.results.length, Math.max(0, Math.floor(offset))) : 0;
        const size = Number.isFinite(limit) ? Math.min(1000, Math.max(1, Math.floor(limit))) : 200;
        const results = task.results.slice(start, start + size).map(row => ({ ...row }));
        return { ...task, results, resultTotal: task.results.length, nextOffset: start + results.length };
    }
    async candidates(user, custom) {
        return (await this.deps.list(user, custom)).filter(exports.isUnlinked).map(item => ({ ...item, key: (0, exports.itemKey)(item) }));
    }
    async start(user, keys, sources, custom, location, concurrency = exports.DEFAULT_CONCURRENCY) {
        if (this.starting.has(user) || ['running', 'cancelling'].includes(this.get(user)?.status || ''))
            throw new Error('已有智能检测任务正在运行');
        if (!Array.isArray(sources) || !sources.length || sources.some(s => !exports.SOURCES.includes(s)))
            throw new Error('请至少选择一个有效平台');
        if (!Array.isArray(keys) || !keys.length || keys.length > 10000 || keys.some(k => typeof k !== 'string'))
            throw new Error('请选择 1 至 10000 首未链接歌曲');
        if (typeof concurrency !== 'number' || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY)
            throw new Error('识别并发数必须是 1 至 4 的整数');
        this.starting.add(user);
        try {
            const selected = new Set(keys);
            const items = (await this.candidates(user, custom)).filter(item => selected.has(item.key));
            if (items.length !== selected.size)
                throw new Error('歌曲状态已变化，请刷新待检测列表');
            const task = { id: node_crypto_1.default.randomUUID(), status: 'running', sources: [...new Set(sources)], custom, location,
                total: items.length, processed: 0, linked: 0, failed: 0, current: '', phase: '', error: '', concurrency,
                results: items.map(item => ({ ...item, status: 'waiting', message: '等待识别' })), updatedAt: Date.now() };
            this.save(user, task);
            this.tasks.set(user, task);
            void this.run(user, task, items).catch(error => {
                task.status = 'error';
                task.error = error.message || String(error);
                try {
                    this.save(user, task);
                }
                catch (e) {
                    console.error('[AutoLink] 保存任务失败', e);
                }
            });
            return this.status(user);
        }
        finally {
            this.starting.delete(user);
        }
    }
    cancel(user) {
        const task = this.get(user);
        if (task?.status === 'running') {
            task.status = 'cancelling';
            this.save(user, task);
        }
        return this.status(user);
    }
    async bounded(operation) {
        let timer;
        try {
            return await Promise.race([operation, new Promise((resolve, reject) => {
                    timer = setTimeout(() => reject(new Error('请求超时')), 30000);
                })]);
        }
        finally {
            clearTimeout(timer);
        }
    }
    async run(user, task, items) {
        let cursor = 0;
        // Fingerprints/searches run in parallel, but file/index writes are serialized.
        let linkTail = Promise.resolve();
        const serializeLink = async (operation) => {
            const work = linkTail.then(operation);
            linkTail = work.catch(() => { });
            return await work;
        };
        const worker = async () => {
            while (task.status === 'running' && cursor < items.length) {
                const index = cursor++;
                await this.processSong(user, task, items[index], task.results[index], serializeLink);
            }
        };
        try {
            await Promise.all(Array.from({ length: Math.min(task.concurrency, items.length) }, () => worker().catch(error => {
                task.status = 'error';
                task.error = error.message || String(error);
            })));
        }
        finally {
            if (task.status !== 'error')
                task.status = task.status === 'cancelling' ? 'cancelled' : 'completed';
            for (const row of task.results) {
                if (ACTIVE_STATES.includes(row.status)) {
                    row.status = task.status === 'error' ? 'interrupted' : 'cancelled';
                    row.message = task.status === 'error' ? '任务异常，处理已中断' : '已停止，未完成关联';
                }
            }
            task.current = '';
            task.phase = '';
            this.save(user, task);
        }
    }
    async processSong(user, task, item, row, serializeLink) {
        const update = (status, message) => {
            row.status = status;
            row.message = message;
            this.save(user, task);
        };
        update('identifying', '正在识别声学指纹……');
        try {
            const duration = (0, exports.seconds)(item.interval);
            if (!duration)
                throw new Error('缺少有效时长，请先补全歌曲信息');
            let identified;
            try {
                identified = (await this.bounded(this.deps.identify(user, item)))[0];
            }
            catch { /* Keyword fallback */ }
            if (task.status !== 'running')
                return;
            const unknown = (s) => !s || ['未知歌曲', '未知歌手', 'unknown'].includes(s.toLowerCase());
            const keyword = unknown(item.name) ? item.filename.replace(/\.[^/.]+$/, '').replace(/^[0-9\-_\s]+/, '')
                : `${item.name} ${unknown(item.singer) ? '' : item.singer}`.trim();
            const queries = [...(identified ? [{ text: `${identified.singer} ${identified.name}`, tolerance: 3 }] : []), { text: keyword, tolerance: 2 }];
            const errors = [];
            const names = { tx: 'QQ 音乐', wy: '网易云音乐', kg: '酷狗音乐', kw: '酷我音乐', mg: '咪咕音乐' };
            let match;
            for (const query of queries) {
                for (const source of task.sources) {
                    if (task.status !== 'running')
                        return;
                    row.searchSource = source;
                    update('searching', `正在搜索 ${names[source]} · ${query.text}`);
                    try {
                        const results = await this.bounded(this.deps.search(query.text, source));
                        match = results.find(r => (0, exports.seconds)(r.interval) > 0 && Math.abs((0, exports.seconds)(r.interval) - duration) <= query.tolerance);
                        if (match) {
                            match = { ...match, source };
                            break;
                        }
                    }
                    catch (e) {
                        errors.push(`${source}: ${e.message}`);
                    }
                }
                if (match)
                    break;
            }
            if (task.status !== 'running')
                return;
            if (match) {
                update('linking', '等待关联并写入歌曲信息……');
                await serializeLink(async () => {
                    if (task.status !== 'running')
                        return;
                    const current = (await this.deps.list(user, task.custom)).find(i => (0, exports.itemKey)(i) === (0, exports.itemKey)(item));
                    if (!current || !(0, exports.isUnlinked)(current))
                        throw new Error('歌曲已被关联或已不存在');
                    if (task.status !== 'running')
                        return;
                    update('linking', '正在链接歌曲并更新元数据……');
                    const linked = await this.deps.link(user, item, match);
                    if (linked?.success === false)
                        throw new Error(linked.message || '关联失败');
                    row.matchedSource = match.source;
                    row.source = match.source;
                    if (match.name)
                        row.name = match.name;
                    if (match.singer)
                        row.singer = match.singer;
                    if (match.img)
                        row.img = match.img;
                    if (linked?.filename)
                        row.coverFilename = linked.filename;
                    task.linked++;
                    task.processed++;
                    update('linked', `已关联 ${match.singer || ''} - ${match.name || ''}`);
                });
            }
            else {
                task.failed++;
                task.processed++;
                update('failed', errors.length ? `未找到匹配；部分平台请求失败：${errors.join('；')}` : '未找到时长符合的歌曲，建议手动关联');
            }
        }
        catch (e) {
            task.failed++;
            task.processed++;
            update('failed', e.message || String(e));
        }
    }
}
exports.AutoLinkQueue = AutoLinkQueue;
