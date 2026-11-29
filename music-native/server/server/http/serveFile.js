"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.serveFile = exports.parseByteRange = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const parseByteRange = (header, size) => {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
    if (!match || (!match[1] && !match[2]) || size <= 0)
        return null;
    const suffix = !match[1];
    const first = Number(suffix ? match[2] : match[1]);
    const last = match[2] && !suffix ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || (suffix && first === 0))
        return null;
    const start = suffix ? Math.max(0, size - first) : first;
    const end = suffix ? size - 1 : Math.min(last, size - 1);
    return start < size && start <= end ? { start, end } : null;
};
exports.parseByteRange = parseByteRange;
const serveFile = (req, res, filename, contentType) => {
    let stat;
    try {
        stat = node_fs_1.default.statSync(filename);
    }
    catch {
        res.writeHead(404);
        res.end();
        return;
    }
    if (!stat.isFile()) {
        res.writeHead(404);
        res.end();
        return;
    }
    const headers = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' };
    // Range has no meaning for HEAD; report the full representation without opening it.
    const range = req.method !== 'HEAD' && req.headers.range ? (0, exports.parseByteRange)(req.headers.range, stat.size) : undefined;
    if (range === null) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}`, 'Content-Length': 0 });
        res.end();
        return;
    }
    headers['Content-Length'] = range ? range.end - range.start + 1 : stat.size;
    if (range)
        headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD' || stat.size === 0) {
        res.end();
        return;
    }
    const stream = node_fs_1.default.createReadStream(filename, range || undefined);
    const cleanup = () => stream.destroy();
    res.once('close', cleanup);
    stream.once('close', () => res.removeListener('close', cleanup));
    stream.once('error', () => res.destroy());
    stream.pipe(res);
};
exports.serveFile = serveFile;
