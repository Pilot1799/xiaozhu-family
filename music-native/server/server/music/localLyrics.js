"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.lookupLocalLyrics = lookupLocalLyrics;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const security_1 = require("../auth/security");
const lrcTool_1 = require("../../utils/lrcTool.js");
const fileCache_1 = require("./fileCache");
const customMusicManager_1 = require("./customMusicManager");
/** All roots are resolved from the authenticated user, never from a supplied absolute path. */
function lookupLocalLyrics(song, user) {
    if (song.filename) {
        if (!['cache', 'music', 'custom'].includes(song.folder || 'cache'))
            throw new Error('歌词目录无效');
        const root = song.folder === 'custom' ? (0, customMusicManager_1.getCustomMusicDir)(user) : (0, fileCache_1.getCacheDir)(user, song.folder === 'music');
        if (!root)
            return { exists: false };
        const audio = (0, security_1.resolveContainedPath)(root, song.filename);
        if (!node_fs_1.default.existsSync(audio))
            return { exists: false };
        const relative = song.filename.slice(0, song.filename.length - node_path_1.default.extname(song.filename).length) + '.lrc';
        const lyric = (0, security_1.resolveContainedPath)(root, relative);
        if (node_fs_1.default.existsSync(lyric)) {
            const content = (0, lrcTool_1.parseLyrics)(node_fs_1.default.readFileSync(lyric, 'utf8').replace(/^\uFEFF/, ''));
            if (content.lyric?.trim())
                return { exists: true, content };
        }
        return { exists: false };
    }
    const cached = (0, fileCache_1.checkLyricCache)(song, user);
    if (cached.exists && (cached.content?.lyric || cached.content?.lrc)?.trim())
        return cached;
    const custom = (0, customMusicManager_1.checkCustomLyricCache)(song, user);
    if (custom.exists)
        return custom;
    return song.includeEmbedded ? (0, fileCache_1.readCachedEmbeddedLyrics)(song, user) : { exists: false };
}
