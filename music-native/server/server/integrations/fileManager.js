"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FileManager = void 0;
exports.handleFileManager = handleFileManager;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_os_1 = __importDefault(require("node:os"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const promises_1 = require("node:stream/promises");
const node_stream_1 = require("node:stream");
const formidable_1 = __importDefault(require("formidable"));
const archiver_1 = require("archiver");
const unzipper_1 = __importDefault(require("unzipper"));
const sharp_1 = __importDefault(require("sharp"));
const security_1 = require("../auth/security");
const MB = 1024 * 1024;
const MAX_UPLOAD = 1024 * MB;
const MAX_TEXT = 8 * MB;
const SESSION_AGE = 3600;
const sessionSecret = node_crypto_1.default.randomBytes(32);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const mimeTypes = {
    txt: 'text/plain', md: 'text/markdown', json: 'application/json', js: 'text/javascript',
    ts: 'text/plain', tsx: 'text/plain', jsx: 'text/plain', css: 'text/css', html: 'text/html',
    xml: 'application/xml', svg: 'image/svg+xml', csv: 'text/csv', yml: 'text/plain', yaml: 'text/plain',
    ini: 'text/plain', conf: 'text/plain', log: 'text/plain', sh: 'text/plain', cjs: 'text/javascript',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
    mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', pdf: 'application/pdf', zip: 'application/zip',
};
const mime = (file) => mimeTypes[node_path_1.default.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
function nameOf(value) {
    if (typeof value !== 'string' || !value || value === '.' || value === '..' ||
        /[<>:"/\\|?*\x00-\x1f]/.test(value) || /[. ]$/.test(value) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value))
        fail('文件名无效');
    return value;
}
const inside = (parent, child) => {
    const relative = node_path_1.default.relative(parent, child);
    return !relative || (!relative.startsWith('..' + node_path_1.default.sep) && relative !== '..' && !node_path_1.default.isAbsolute(relative));
};
const exists = async (file) => {
    try {
        await node_fs_1.default.promises.lstat(file);
        return true;
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return false;
        throw error;
    }
};
const noClobber = async (file) => { if (await exists(file))
    fail('目标已存在，请更改名称或选择其他目录', 409); };
/** VueFinder 4 RemoteDriver contract. No absolute host paths are sent to clients. */
class FileManager {
    roots;
    constructor(roots) { this.roots = Object.fromEntries(Object.entries(roots).map(([key, value]) => [key, node_path_1.default.resolve(value)])); }
    resolve(input = 'root://') {
        if (typeof input !== 'string')
            fail('路径无效');
        const match = /^([a-z]+):\/\/(.*)$/.exec(input);
        if (!match || !Object.hasOwn(this.roots, match[1]))
            fail('存储位置无效');
        const [, storage, relative] = match;
        if (relative.includes('\\') || relative.startsWith('/') || relative.split('/').some(p => p === '..' || p === '.'))
            fail('路径无效');
        relative.split('/').filter(Boolean).forEach(nameOf);
        const root = this.roots[storage];
        const absolute = (0, security_1.resolveContainedPath)(root, relative);
        // Do not traverse symlinks, including links inside copied folders.
        let current = root;
        for (const segment of relative.split('/').filter(Boolean)) {
            current = node_path_1.default.join(current, segment);
            try {
                if (node_fs_1.default.lstatSync(current).isSymbolicLink())
                    fail('不支持符号链接', 403);
            }
            catch (error) {
                if (error.code !== 'ENOENT')
                    throw error;
            }
        }
        return { absolute, storage, root, virtual: `${storage}://${node_path_1.default.relative(root, absolute).split(node_path_1.default.sep).join('/')}` };
    }
    mutable(file) {
        if (Object.values(this.roots).some(root => inside(file, root)))
            fail('不能修改存储根目录或其父目录', 403);
    }
    async directory(input) {
        const result = this.resolve(input);
        if (!(await node_fs_1.default.promises.stat(result.absolute)).isDirectory())
            fail('目标不是文件夹');
        return result;
    }
    child(parent, name) { return parent + (parent.endsWith('/') ? '' : '/') + nameOf(name); }
    async entry(input) {
        const loc = this.resolve(input);
        const stat = await node_fs_1.default.promises.stat(loc.absolute);
        if (!stat.isDirectory() && !stat.isFile())
            fail('不支持此文件类型');
        const dir = node_path_1.default.relative(loc.root, node_path_1.default.dirname(loc.absolute)).split(node_path_1.default.sep).join('/');
        return {
            path: loc.virtual, storage: loc.storage, dir: `${loc.storage}://${dir === '..' ? '' : dir}`,
            basename: node_path_1.default.basename(loc.absolute), extension: stat.isDirectory() ? '' : node_path_1.default.extname(loc.absolute).slice(1),
            type: stat.isDirectory() ? 'dir' : 'file', file_size: stat.isDirectory() ? null : stat.size,
            last_modified: Math.floor(stat.mtimeMs / 1000), mime_type: stat.isDirectory() ? null : mime(loc.absolute), visibility: 'private',
        };
    }
    async list(input = 'root://') {
        const loc = await this.directory(input);
        const files = [];
        for (const item of await node_fs_1.default.promises.readdir(loc.absolute, { withFileTypes: true })) {
            if (item.isSymbolicLink() || (!item.isFile() && !item.isDirectory()))
                continue;
            try {
                files.push(await this.entry(this.child(loc.virtual, item.name)));
            }
            catch (error) {
                if (error.code !== 'ENOENT' && error.code !== 'EACCES' && error.status !== 403)
                    throw error;
            }
        }
        return { storages: Object.keys(this.roots), dirname: loc.virtual, files, read_only: false };
    }
    items(value) {
        if (!Array.isArray(value) || !value.length || value.length > 1000 || value.some(v => typeof v !== 'string'))
            fail('请选择 1 至 1000 个文件');
        const items = [...new Set(value)];
        const paths = items.map(v => this.resolve(v).absolute);
        if (paths.some((p, i) => paths.some((q, j) => i !== j && inside(p, q))))
            fail('不能同时选择文件夹和它的子项');
        return items;
    }
    async scan(input) {
        const loc = this.resolve(input);
        const stat = await node_fs_1.default.promises.lstat(loc.absolute);
        if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()))
            fail('目录内包含不支持的链接或特殊文件', 403);
        const result = [input];
        if (stat.isDirectory())
            for (const name of await node_fs_1.default.promises.readdir(loc.absolute))
                result.push(...await this.scan(this.child(input, name)));
        if (result.length > 100000)
            fail('目录项目过多，请分批操作', 413);
        return result;
    }
    async search(params) {
        const base = await this.directory(params.path);
        const filter = String(params.filter || '').toLocaleLowerCase();
        const files = [];
        const queue = [base.virtual];
        let visited = 0;
        while (queue.length) {
            const listing = await this.list(queue.shift());
            for (const file of listing.files) {
                if (++visited > 100000)
                    fail('搜索范围过大，请选择更小的目录', 413);
                if (file.type === 'dir' && (params.deep === '1' || params.deep === true))
                    queue.push(file.path);
                const size = file.file_size ?? 0;
                const sizeMatch = !params.size || params.size === 'all' || (file.type === 'file' && (params.size === 'small' ? size < MB : params.size === 'medium' ? size >= MB && size < 100 * MB : params.size === 'large' && size >= 100 * MB));
                if (file.basename.toLocaleLowerCase().includes(filter) && sizeMatch)
                    files.push(file);
                if (files.length > 10000)
                    fail('结果过多，请缩小搜索范围', 413);
            }
        }
        return { dirname: base.virtual, storages: Object.keys(this.roots), read_only: false, files };
    }
    async mutate(action, p) {
        if (action === 'save') {
            const loc = this.resolve(p.path);
            this.mutable(loc.absolute);
            const stat = await node_fs_1.default.promises.stat(loc.absolute);
            if (!stat.isFile() || stat.size > MAX_TEXT || typeof p.content !== 'string' || Buffer.byteLength(p.content) > MAX_TEXT)
                fail('仅支持编辑 8 MiB 以内的文本文件', 413);
            const old = await node_fs_1.default.promises.readFile(loc.absolute);
            if (old.includes(0) || (!mime(loc.absolute).startsWith('text/') && !['application/json', 'application/xml', 'image/svg+xml'].includes(mime(loc.absolute))))
                fail('不支持编辑此二进制文件');
            await node_fs_1.default.promises.writeFile(loc.absolute, p.content, 'utf8');
            return '文件已保存';
        }
        const current = await this.directory(p.path || p.destination);
        if (action === 'create-file' || action === 'create-folder') {
            const target = this.resolve(this.child(current.virtual, p.name)).absolute;
            await noClobber(target);
            if (action === 'create-file')
                await node_fs_1.default.promises.writeFile(target, '', { flag: 'wx' });
            else
                await node_fs_1.default.promises.mkdir(target);
        }
        else if (action === 'rename') {
            const src = this.resolve(p.item);
            this.mutable(src.absolute);
            if (node_path_1.default.dirname(src.absolute) !== current.absolute)
                fail('文件不在当前目录');
            const dst = this.resolve(this.child(current.virtual, p.name)).absolute;
            await noClobber(dst);
            await node_fs_1.default.promises.rename(src.absolute, dst);
        }
        else if (action === 'delete') {
            const selected = this.items(p.items?.map((item) => item.path));
            const targets = selected.map(v => this.resolve(v));
            for (const item of targets) {
                this.mutable(item.absolute);
                await node_fs_1.default.promises.lstat(item.absolute);
            }
            for (const item of targets)
                await node_fs_1.default.promises.rm(item.absolute, { recursive: true });
            return { ...await this.list(current.virtual), deleted: selected.map(v => ({ path: v })) };
        }
        else if (action === 'copy' || action === 'move') {
            const destination = await this.directory(p.destination);
            const selected = this.items(p.sources);
            const targets = selected.map(v => {
                const src = this.resolve(v);
                this.mutable(src.absolute);
                const dst = this.resolve(this.child(destination.virtual, node_path_1.default.basename(src.absolute))).absolute;
                if (inside(src.absolute, dst))
                    fail('不能复制或移动到自身或子目录');
                return { src, dst };
            });
            if (new Set(targets.map(v => v.dst.toLowerCase())).size !== targets.length)
                fail('所选文件存在重名', 409);
            for (const { src, dst } of targets) {
                await this.scan(src.virtual);
                await noClobber(dst);
            }
            for (const { src, dst } of targets) {
                if (action === 'copy')
                    await node_fs_1.default.promises.cp(src.absolute, dst, { recursive: true, force: false, errorOnExist: true });
                else {
                    try {
                        await node_fs_1.default.promises.rename(src.absolute, dst);
                    }
                    catch (error) {
                        if (error.code !== 'EXDEV')
                            throw error;
                        await node_fs_1.default.promises.cp(src.absolute, dst, { recursive: true, force: false, errorOnExist: true });
                        await node_fs_1.default.promises.rm(src.absolute, { recursive: true });
                    }
                }
            }
        }
        else if (action === 'archive') {
            const destination = await this.directory(p.destination || p.path);
            const name = nameOf(p.name);
            const target = this.resolve(this.child(destination.virtual, name.toLowerCase().endsWith('.zip') ? name : `${name}.zip`)).absolute;
            await noClobber(target);
            const selected = this.items(p.items?.map((item) => item.path));
            const entries = [];
            const basenames = new Set();
            for (const value of selected) {
                const src = this.resolve(value);
                if (inside(src.absolute, target))
                    fail('压缩包不能放在被压缩目录内');
                const base = node_path_1.default.basename(src.absolute);
                if (basenames.has(base.toLowerCase()))
                    fail('所选文件存在重名', 409);
                basenames.add(base.toLowerCase());
                for (const item of await this.scan(value)) {
                    const loc = this.resolve(item);
                    entries.push({ file: loc.absolute, name: node_path_1.default.join(base, node_path_1.default.relative(src.absolute, loc.absolute)).split(node_path_1.default.sep).join('/'), dir: (await node_fs_1.default.promises.stat(loc.absolute)).isDirectory() });
                }
            }
            const tmp = await node_fs_1.default.promises.mkdtemp(node_path_1.default.join(node_os_1.default.tmpdir(), 'lx-zip-'));
            try {
                const zip = new archiver_1.ZipArchive({ zlib: { level: 6 } });
                const out = (0, promises_1.pipeline)(zip, node_fs_1.default.createWriteStream(node_path_1.default.join(tmp, 'archive.zip')));
                for (const entry of entries) {
                    if (entry.dir)
                        zip.append('', { name: entry.name + '/' });
                    else
                        zip.file(entry.file, { name: entry.name });
                }
                await Promise.all([zip.finalize(), out]);
                await node_fs_1.default.promises.copyFile(node_path_1.default.join(tmp, 'archive.zip'), target, node_fs_1.default.constants.COPYFILE_EXCL);
            }
            finally {
                await node_fs_1.default.promises.rm(tmp, { recursive: true, force: true });
            }
        }
        else if (action === 'unarchive') {
            const src = this.resolve(p.item);
            if (node_path_1.default.extname(src.absolute).toLowerCase() !== '.zip')
                fail('仅支持 ZIP 压缩包');
            const destination = await this.directory(p.destination || p.path);
            const zip = await unzipper_1.default.Open.file(src.absolute);
            if (zip.files.length > 10000)
                fail('压缩包项目过多', 413);
            let expanded = 0;
            const topNames = new Set();
            const seen = new Set();
            for (const entry of zip.files) {
                const relative = entry.path.replace(/\/$/, '');
                if (!relative || relative.includes('\\') || relative.startsWith('/'))
                    fail('压缩包包含非法路径');
                relative.split('/').forEach(nameOf);
                if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000)
                    fail('压缩包包含符号链接');
                if (seen.has(relative.toLowerCase()))
                    fail('压缩包包含重名项目', 409);
                seen.add(relative.toLowerCase());
                topNames.add(relative.split('/')[0]);
                expanded += entry.uncompressedSize;
                if (expanded > 2 * MAX_UPLOAD)
                    fail('解压内容超过 2 GiB', 413);
            }
            for (const name of topNames)
                await noClobber(this.resolve(this.child(destination.virtual, name)).absolute);
            const tmp = await node_fs_1.default.promises.mkdtemp(node_path_1.default.join(node_os_1.default.tmpdir(), 'lx-extract-'));
            try {
                let actual = 0;
                for (const entry of zip.files) {
                    const target = (0, security_1.resolveContainedPath)(tmp, entry.path);
                    if (entry.type === 'Directory')
                        await node_fs_1.default.promises.mkdir(target, { recursive: true });
                    else {
                        await node_fs_1.default.promises.mkdir(node_path_1.default.dirname(target), { recursive: true });
                        const limit = new node_stream_1.Transform({ transform(chunk, _encoding, cb) { actual += chunk.length; cb(actual > 2 * MAX_UPLOAD ? new Error('解压内容超过 2 GiB') : null, chunk); } });
                        await (0, promises_1.pipeline)(entry.stream(), limit, node_fs_1.default.createWriteStream(target, { flags: 'wx' }));
                    }
                }
                for (const name of topNames)
                    await node_fs_1.default.promises.cp(node_path_1.default.join(tmp, name), this.resolve(this.child(destination.virtual, name)).absolute, { recursive: true, force: false, errorOnExist: true });
            }
            finally {
                await node_fs_1.default.promises.rm(tmp, { recursive: true, force: true });
            }
        }
        else
            fail('不支持的文件操作', 404);
        return this.list(current.virtual);
    }
    async upload(req) {
        const tmp = await node_fs_1.default.promises.mkdtemp(node_path_1.default.join(node_os_1.default.tmpdir(), 'lx-upload-'));
        try {
            const form = (0, formidable_1.default)({ uploadDir: tmp, maxFileSize: MAX_UPLOAD, maxTotalFileSize: MAX_UPLOAD, maxFiles: 20, maxFieldsSize: MB, allowEmptyFiles: true, minFileSize: 0 });
            const [fields, files] = await form.parse(req);
            const parent = await this.directory(fields.path?.[0]);
            const uploads = Object.values(files).flat().filter(Boolean);
            if (!uploads.length)
                fail('没有收到文件');
            const overwrite = fields.overwrite?.[0] === '1';
            for (const file of uploads) {
                const target = this.resolve(this.child(parent.virtual, file.originalFilename)).absolute;
                this.mutable(target);
                if (!overwrite)
                    await noClobber(target);
                else if (await exists(target) && !(await node_fs_1.default.promises.stat(target)).isFile())
                    fail('目标不是文件');
                await node_fs_1.default.promises.copyFile(file.filepath, target, overwrite ? 0 : node_fs_1.default.constants.COPYFILE_EXCL);
            }
            return this.list(parent.virtual);
        }
        finally {
            await node_fs_1.default.promises.rm(tmp, { recursive: true, force: true });
        }
    }
}
exports.FileManager = FileManager;
function json(res, status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(value));
}
const sign = (value, password) => node_crypto_1.default.createHmac('sha256', sessionSecret).update(password + '\0' + value).digest('hex');
function hasMediaSession(req, password) {
    const token = (0, security_1.parseCookies)(req.headers.cookie).lx_files || '';
    const [expires, signature] = token.split('.');
    if (!/^\d+$/.test(expires || '') || !/^[a-f0-9]{64}$/.test(signature || '') || Number(expires) < Date.now())
        return false;
    const expected = sign(expires, password);
    return signature.length === expected.length && node_crypto_1.default.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
async function readJson(req) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_TEXT + MB)
            fail('请求内容过大', 413);
        chunks.push(chunk);
    }
    try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data))
            fail('请求格式无效');
        return data;
    }
    catch {
        return fail('请求 JSON 无效');
    }
}
let mutationQueue = Promise.resolve();
function serialize(task) {
    const next = mutationQueue.then(task, task);
    mutationQueue = next.catch(() => { });
    return next;
}
/** Header auth for all API calls; scoped HttpOnly cookie only for media GET/HEAD. */
async function handleFileManager(req, res, roots, password) {
    try {
        if (typeof password !== 'string' || !password)
            return json(res, 401, { message: '请先配置管理密码并登录' });
        const url = new URL(req.url || '/', 'http://localhost');
        const action = url.pathname.slice('/api/files'.length).replace(/^\//, '');
        const media = ['preview', 'download', 'thumbnail'].includes(action);
        const authenticated = typeof req.headers['x-frontend-auth'] === 'string' && req.headers['x-frontend-auth'] === password;
        if (!authenticated && !(media && ['GET', 'HEAD'].includes(req.method || '') && hasMediaSession(req, password)))
            return json(res, 401, { message: '登录已失效，请返回管理后台重新登录' });
        const get = ['GET', 'HEAD'].includes(req.method || '');
        if ((['', 'search', 'preview', 'download', 'thumbnail'].includes(action) && !get) || (!['', 'search', 'preview', 'download', 'thumbnail'].includes(action) && req.method !== 'POST'))
            return json(res, 405, { message: '不支持的请求方法' });
        const manager = new FileManager(roots);
        if (action === 'session') {
            const expiry = String(Date.now() + SESSION_AGE * 1000);
            const secure = 'encrypted' in req.socket && req.socket.encrypted;
            res.setHeader('Set-Cookie', `lx_files=${expiry}.${sign(expiry, password)}; HttpOnly; SameSite=Strict; Path=/api/files; Max-Age=${SESSION_AGE}${secure ? '; Secure' : ''}`);
            return json(res, 200, { storages: Object.keys(roots), maxFileSize: MAX_UPLOAD });
        }
        if (media) {
            const loc = manager.resolve(url.searchParams.get('path'));
            const stat = await node_fs_1.default.promises.stat(loc.absolute);
            if (!stat.isFile())
                fail('目标不是文件');
            // User-managed HTML/SVG must never execute in the admin origin.
            res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Cache-Control', 'private, no-store');
            if (action === 'thumbnail') {
                if (!/^image\/(png|jpeg|gif|webp|avif)$/.test(mime(loc.absolute)) || stat.size > 50 * MB)
                    fail('不支持此图片缩略图');
                const buffer = await (0, sharp_1.default)(loc.absolute, { limitInputPixels: 40000000 }).rotate().resize(160, 160, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
                res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': buffer.length });
                res.end(req.method === 'HEAD' ? undefined : buffer);
                return;
            }
            const type = mime(loc.absolute);
            const safeType = ['text/html', 'image/svg+xml', 'text/javascript', 'application/xml'].includes(type) ? 'text/plain; charset=utf-8' : type;
            res.setHeader('Content-Type', action === 'download' ? 'application/octet-stream' : safeType);
            res.setHeader('Content-Disposition', `${action === 'download' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(node_path_1.default.basename(loc.absolute)).replace(/['()]/g, c => '%' + c.charCodeAt(0).toString(16))}`);
            res.setHeader('Accept-Ranges', 'bytes');
            let start = 0, end = stat.size - 1;
            const range = req.headers.range;
            if (range) {
                const match = /^bytes=(\d*)-(\d*)$/.exec(range);
                if (!match || (!match[1] && !match[2])) {
                    res.setHeader('Content-Range', `bytes */${stat.size}`);
                    res.writeHead(416);
                    res.end();
                    return;
                }
                if (!match[1])
                    start = Math.max(0, stat.size - Number(match[2]));
                else {
                    start = Number(match[1]);
                    if (match[2])
                        end = Math.min(end, Number(match[2]));
                }
                if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= stat.size) {
                    res.setHeader('Content-Range', `bytes */${stat.size}`);
                    res.writeHead(416);
                    res.end();
                    return;
                }
                res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
            }
            res.setHeader('Content-Length', Math.max(0, end - start + 1));
            res.writeHead(range ? 206 : 200);
            if (req.method === 'HEAD' || !stat.size)
                res.end();
            else
                await (0, promises_1.pipeline)(node_fs_1.default.createReadStream(loc.absolute, { start, end }), res);
            return;
        }
        if (!action)
            return json(res, 200, await manager.list(url.searchParams.get('path') || 'root://'));
        if (action === 'search')
            return json(res, 200, await manager.search(Object.fromEntries(url.searchParams)));
        if (action === 'upload')
            return json(res, 200, await serialize(() => manager.upload(req)));
        const params = await readJson(req);
        return json(res, 200, await serialize(() => manager.mutate(action, params)));
    }
    catch (error) {
        if (res.headersSent) {
            if (!res.writableEnded)
                res.destroy();
            return;
        }
        const codes = {
            ENOENT: [404, '文件或目录不存在'], EEXIST: [409, '目标已存在'], ENOTEMPTY: [409, '目标目录非空'],
            EACCES: [403, '没有访问权限'], EPERM: [403, '文件被占用或没有访问权限'], ENOSPC: [507, '磁盘空间不足'],
        };
        const [status, message] = codes[error.code] || [error.status || error.httpCode || 500, error.status ? error.message : '文件操作失败，请检查文件状态后重试'];
        json(res, status, { message });
    }
}
