"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.readRatingPreferences = readRatingPreferences;
exports.saveRatingPreferences = saveRatingPreferences;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const user_1 = require("../../user/index.js");
const preferenceFile = (user) => node_path_1.default.join(global.lx.userPath, (0, user_1.getUserDirname)(user), 'rating', 'preferences.json');
function readRatingPreferences(user) {
    const file = preferenceFile(user);
    if (!node_fs_1.default.existsSync(file))
        return { dislikeAutoRating: false };
    try {
        const data = JSON.parse(node_fs_1.default.readFileSync(file, 'utf8'));
        return { dislikeAutoRating: data.dislikeAutoRating === true };
    }
    catch {
        console.warn('[评分设置] 用户设置无法读取，自动补分暂按关闭处理:', user);
        return { dislikeAutoRating: false };
    }
}
function saveRatingPreferences(user, value) {
    if (typeof value !== 'boolean')
        throw new Error('dislikeAutoRating must be boolean');
    const data = { dislikeAutoRating: value };
    const file = preferenceFile(user);
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(file), { recursive: true });
    node_fs_1.default.writeFileSync(file + '.tmp', JSON.stringify(data), 'utf8');
    node_fs_1.default.renameSync(file + '.tmp', file);
    return data;
}
