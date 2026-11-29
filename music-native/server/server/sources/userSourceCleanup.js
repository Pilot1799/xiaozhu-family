"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteUserSourceFiles = deleteUserSourceFiles;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
/** Only remove a private source directory; never the shared _open directory. */
function deleteUserSourceFiles(username) {
    if (!username || username === '_open' || username === 'open' || username === '.' || username === '..' || /[\\/:]/.test(username)) {
        throw new Error('Invalid private source owner');
    }
    const root = node_path_1.default.resolve(process.env.DATA_PATH || node_path_1.default.join(process.cwd(), 'data'), 'users', 'source');
    const target = node_path_1.default.resolve(root, username);
    if (node_path_1.default.dirname(target) !== root)
        throw new Error('Invalid private source directory');
    node_fs_1.default.rmSync(target, { recursive: true, force: true });
}
