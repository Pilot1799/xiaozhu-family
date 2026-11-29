"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.hashBackupFile = hashBackupFile;
exports.backupFileVersion = backupFileVersion;
const node_fs_1 = __importDefault(require("node:fs"));
const node_crypto_1 = __importDefault(require("node:crypto"));
/** Fixed memory use even for multi-gigabyte audio files. */
function hashBackupFile(file) {
    const hash = node_crypto_1.default.createHash('sha256');
    const fd = node_fs_1.default.openSync(file, 'r');
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    try {
        let count;
        while ((count = node_fs_1.default.readSync(fd, buffer, 0, buffer.length, null)) > 0)
            hash.update(buffer.subarray(0, count));
        return hash.digest('hex');
    }
    finally {
        node_fs_1.default.closeSync(fd);
    }
}
function backupFileVersion(file) {
    if (!node_fs_1.default.existsSync(file))
        return 'missing';
    const stat = node_fs_1.default.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink())
        throw new Error('恢复目标不是普通文件：' + file);
    return `${stat.size}:${stat.mtimeMs}:${hashBackupFile(file)}`;
}
