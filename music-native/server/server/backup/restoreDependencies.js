"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.markRestoreDependencies = markRestoreDependencies;
exports.mergeRestoreDependency = mergeRestoreDependency;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
/** Missing-only restores keep business data but must merge metadata describing newly added files. */
function markRestoreDependencies(files) {
    const added = files.filter(f => f.action === 'add');
    for (const file of files) {
        if (file.action !== 'skip')
            continue;
        if (file.relative.endsWith('/music_index.json') && added.some(f => node_path_1.default.posix.dirname(f.relative) === node_path_1.default.posix.dirname(file.relative)))
            file.action = 'merge';
        if (file.relative.endsWith('/snapshotInfo.json')) {
            const parent = node_path_1.default.posix.dirname(file.relative);
            const base = parent.endsWith('/snapshot') ? parent + '/' : parent + '/snapshot/';
            if (added.some(f => f.relative.startsWith(base) && node_path_1.default.posix.basename(f.relative).startsWith('snapshot_')))
                file.action = 'merge';
        }
    }
}
function mergeRestoreDependency(file, staged, files) {
    const local = JSON.parse(node_fs_1.default.readFileSync(file.local, 'utf8'));
    const cloud = JSON.parse(node_fs_1.default.readFileSync(staged, 'utf8'));
    if (!local || !cloud || Array.isArray(local) || Array.isArray(cloud))
        throw new Error('索引格式无效，已取消恢复：' + file.relative);
    if (file.relative.endsWith('/music_index.json')) {
        const base = node_path_1.default.dirname(file.local);
        for (const [id, value] of Object.entries(cloud)) {
            const item = value;
            if (Object.hasOwn(local, id) || !item || typeof item.filename !== 'string')
                continue;
            const target = node_path_1.default.resolve(base, item.filename);
            if (!target.startsWith(base + node_path_1.default.sep))
                throw new Error('音乐索引文件名越界');
            if (node_fs_1.default.existsSync(target) || files.some(f => f.action === 'add' && node_path_1.default.resolve(f.local) === target))
                local[id] = item;
        }
    }
    else {
        if (!Array.isArray(local.list) || !Array.isArray(cloud.list))
            throw new Error('快照索引格式无效');
        const folder = node_path_1.default.dirname(file.local).endsWith(node_path_1.default.sep + 'snapshot') ? node_path_1.default.dirname(file.local) : node_path_1.default.join(node_path_1.default.dirname(file.local), 'snapshot');
        const added = files.filter(f => f.action === 'add' && node_path_1.default.dirname(f.local) === folder).map(f => node_path_1.default.basename(f.local).replace(/^snapshot_/, ''));
        // Keep local latest/clients/time; cloud latest becomes an available historical snapshot.
        local.list = [...new Set([...local.list, ...cloud.list, cloud.latest, ...added])].filter(id => typeof id === 'string' && id !== local.latest && (node_fs_1.default.existsSync(node_path_1.default.join(folder, 'snapshot_' + id)) || added.includes(id)));
    }
    node_fs_1.default.writeFileSync(staged, JSON.stringify(local, null, 2));
}
