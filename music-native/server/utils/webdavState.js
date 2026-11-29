"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.webdavManifestName = void 0;
exports.parseWebdavManifest = parseWebdavManifest;
exports.webdavStatePath = webdavStatePath;
exports.readWebdavState = readWebdavState;
exports.saveWebdavState = saveWebdavState;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const backupPolicy_1 = require("./backupPolicy");
exports.webdavManifestName = '.lx-backup-manifest.json';
function parseWebdavManifest(value) {
    if (value?.schema !== 1 || !value.files || typeof value.files !== 'object' || Array.isArray(value.files))
        throw new Error('WebDAV 备份清单格式无效');
    for (const [relative, entry] of Object.entries(value.files)) {
        const file = entry;
        if (!(0, backupPolicy_1.backupType)(relative) || !Number.isSafeInteger(file?.size) || file.size < 0 || !/^[a-f0-9]{64}$/.test(file?.hash))
            throw new Error('WebDAV 备份清单条目无效');
    }
    return value.files;
}
function webdavStatePath(dataPath, identity) {
    return node_path_1.default.join(dataPath, 'runtime', 'webdav-baselines', node_crypto_1.default.createHash('sha256').update(identity).digest('hex') + '.json');
}
function readWebdavState(file) {
    try {
        const state = JSON.parse(node_fs_1.default.readFileSync(file, 'utf8'));
        parseWebdavManifest({ schema: 1, files: state.remote });
        for (const entries of [state.files, state.zip]) {
            if (!Array.isArray(entries) || entries.some(entry => !Array.isArray(entry) || entry.length !== 2 || !(0, backupPolicy_1.backupType)(entry[0]) || typeof entry[1] !== 'string' || !/^[a-f0-9]{64}$/.test(entry[1])))
                throw new Error('基线格式无效');
        }
        return state;
    }
    catch (error) {
        if (error.code !== 'ENOENT')
            console.warn('[WebDAV] 本地增量基线不可用，将重新备份');
        return { files: [], zip: [], remote: {} };
    }
}
function saveWebdavState(file, state) {
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(file), { recursive: true });
    node_fs_1.default.writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
    node_fs_1.default.renameSync(file + '.tmp', file);
}
