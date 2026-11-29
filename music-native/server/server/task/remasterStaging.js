"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.remasterStaging = exports.RemasterStagingStore = exports.isRemasterStage = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const PREFIX = '.remaster-staging/';
const isRemasterStage = (username) => !!username?.startsWith(PREFIX);
exports.isRemasterStage = isRemasterStage;
// Only task metadata lives in JSON. Native tagging and atomic replacement need
// real temporary audio files; keep those outside the user's music/cache trees.
class RemasterStagingStore {
    records;
    runtimeDir;
    constructor(runtimeDir) { this.runtimeDir = runtimeDir; }
    get file() { return node_path_1.default.join(this.runtimeDir(), 'remaster-staging.json'); }
    get tempRoot() { return node_path_1.default.resolve(this.runtimeDir(), 'remaster-temp'); }
    load() {
        if (!this.records) {
            this.records = node_fs_1.default.existsSync(this.file)
                ? JSON.parse(node_fs_1.default.readFileSync(this.file, 'utf8')).tasks || {}
                : {};
        }
        return this.records;
    }
    save() {
        node_fs_1.default.mkdirSync(this.runtimeDir(), { recursive: true });
        const temp = this.file + '.tmp';
        node_fs_1.default.writeFileSync(temp, JSON.stringify({ version: 1, tasks: this.load() }, null, 2));
        node_fs_1.default.renameSync(temp, this.file);
    }
    initialize() {
        this.load();
        if (!node_fs_1.default.existsSync(this.file))
            this.save();
    }
    id(username) {
        const id = username.slice(PREFIX.length);
        if (!username.startsWith(PREFIX) || !/^[a-f0-9]{24}$/.test(id))
            throw new Error('Invalid remaster staging ID');
        return id;
    }
    get(username) {
        const stage = this.load()[this.id(username)];
        if (!stage)
            throw new Error('Remaster staging task is no longer active');
        return stage;
    }
    create(owner, namingPattern) {
        const id = node_crypto_1.default.randomBytes(12).toString('hex');
        this.load()[id] = { owner, namingPattern, createdAt: Date.now(), indexes: { cache: {}, music: {} } };
        this.save();
        return PREFIX + id;
    }
    directory(username, folder) {
        this.get(username);
        const dir = node_path_1.default.join(this.tempRoot, this.id(username), folder);
        node_fs_1.default.mkdirSync(dir, { recursive: true });
        return dir;
    }
    readIndex(username, folder) { return this.get(username).indexes[folder]; }
    writeIndex(username, folder, index) {
        this.get(username).indexes[folder] = index;
        this.save();
    }
    release(username) {
        const id = this.id(username);
        const dir = node_path_1.default.resolve(this.tempRoot, id);
        if (node_path_1.default.dirname(dir) !== this.tempRoot)
            throw new Error('Invalid staging cleanup path');
        node_fs_1.default.rmSync(dir, { recursive: true, force: true });
        delete this.load()[id];
        this.save();
        // Remove the temporary container when the last task finishes.
        if (node_fs_1.default.existsSync(this.tempRoot) && node_fs_1.default.readdirSync(this.tempRoot).length === 0)
            node_fs_1.default.rmdirSync(this.tempRoot);
    }
}
exports.RemasterStagingStore = RemasterStagingStore;
exports.remasterStaging = new RemasterStagingStore(() => node_path_1.default.join(global.lx.dataPath, 'runtime'));
