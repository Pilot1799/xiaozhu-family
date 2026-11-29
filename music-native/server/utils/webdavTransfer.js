"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.missingWebdavFile = void 0;
exports.downloadWebdavFile = downloadWebdavFile;
exports.uploadWebdavFile = uploadWebdavFile;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_stream_1 = require("node:stream");
const promises_1 = require("node:stream/promises");
const backupFiles_1 = require("./backupFiles");
const missingWebdavFile = (error) => Number(error?.status || error?.response?.status) === 404;
exports.missingWebdavFile = missingWebdavFile;
async function downloadWebdavFile(client, remote, target, size, signal, etag) {
    if (!Number.isSafeInteger(size) || size < 0)
        throw new Error('云端文件大小无效：' + remote);
    const timeout = AbortSignal.timeout(300_000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let received = 0;
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(target), { recursive: true });
    const stream = client.createReadStream(remote, { signal: combined, headers: etag ? { 'If-Match': etag } : {} });
    try {
        await (0, promises_1.pipeline)(stream, new node_stream_1.Transform({ transform(chunk, _encoding, next) {
                received += chunk.length;
                if (received > size)
                    next(new Error('云端文件超过声明大小：' + remote));
                else
                    next(null, chunk);
            } }), node_fs_1.default.createWriteStream(target, { mode: 0o600 }), { signal: combined });
        if (received !== size)
            throw new Error('云端文件下载不完整：' + remote);
    }
    catch (error) {
        node_fs_1.default.rmSync(target, { force: true });
        throw error;
    }
    finally {
        stream.destroy();
    }
}
/** PUT a temporary sibling then MOVE, so a failed upload cannot replace a valid backup. */
async function uploadWebdavFile(client, local, remote, size, onBytes, expectedHash = (0, backupFiles_1.hashBackupFile)(local)) {
    const temporary = remote + '.' + node_crypto_1.default.randomUUID() + '.part';
    const signal = AbortSignal.timeout(300_000);
    const input = node_fs_1.default.createReadStream(local);
    const hash = node_crypto_1.default.createHash('sha256');
    let uploaded = 0;
    const stream = new node_stream_1.Transform({ transform(chunk, _encoding, next) { hash.update(chunk); uploaded += chunk.length; onBytes?.(uploaded); next(null, chunk); } });
    input.on('error', error => stream.destroy(error));
    input.pipe(stream);
    try {
        if (await client.putFileContents(temporary, stream, { overwrite: true, signal }) === false)
            throw new Error('WebDAV 上传被拒绝');
        if (uploaded !== size || hash.digest('hex') !== expectedHash)
            throw new Error('上传期间文件变化，未替换云端原副本');
        const info = await client.stat(temporary, { signal });
        if (Number(info.size) !== size)
            throw new Error('WebDAV 上传后大小不一致');
        await client.moveFile(temporary, remote, { overwrite: true, signal });
    }
    finally {
        stream.destroy();
        input.destroy();
        try {
            await client.deleteFile(temporary, { signal: AbortSignal.timeout(10_000) });
        }
        catch { /* MOVE already removed it, or cleanup will be retried later. */ }
    }
}
