"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerDislikeMigration = registerDislikeMigration;
exports.recoverRatingTransaction = recoverRatingTransaction;
exports.commitRatingFiles = commitRatingFiles;
exports.planRatingMigration = planRatingMigration;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = require("node:crypto");
const live = new Map();
function registerDislikeMigration(dir, manager) { live.set(node_path_1.default.resolve(dir), new WeakRef(manager)); recoverRatingTransaction(dir); }
const replace = (file, value) => {
    if (value === null) {
        if (node_fs_1.default.existsSync(file))
            node_fs_1.default.unlinkSync(file);
        return;
    }
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(file), { recursive: true });
    node_fs_1.default.writeFileSync(file + '.transaction.tmp', value, { encoding: 'utf8', flush: true });
    node_fs_1.default.renameSync(file + '.transaction.tmp', file);
};
/** A durable redo journal finishes interrupted commits before another rating read. */
function recoverRatingTransaction(dir) {
    const journal = node_path_1.default.join(dir, 'rating', 'transaction.json');
    if (!node_fs_1.default.existsSync(journal))
        return;
    const entries = JSON.parse(node_fs_1.default.readFileSync(journal, 'utf8'));
    if (!Array.isArray(entries))
        throw new Error('Invalid rating transaction');
    for (const entry of entries) {
        if (!entry || typeof entry.file !== 'string' || typeof entry.after !== 'string')
            throw new Error('Invalid rating transaction');
        const target = node_path_1.default.resolve(dir, entry.file);
        const relative = node_path_1.default.relative(dir, target).replaceAll('\\', '/');
        if (!target.startsWith(node_path_1.default.resolve(dir) + node_path_1.default.sep) || !/^(subsonic-meta\.json|rating\/songs\.json|dislike\/snapshotInfo\.json|dislike\/snapshot\/snapshot_[a-f0-9]{32})$/.test(relative))
            throw new Error('Invalid rating transaction path');
    }
    for (const entry of entries)
        replace(node_path_1.default.resolve(dir, entry.file), entry.after);
    node_fs_1.default.unlinkSync(journal);
    if (entries.some(entry => entry.file.replaceAll('\\', '/') === 'dislike/snapshotInfo.json'))
        refreshLive(dir);
}
function refreshLive(dir) {
    const manager = live.get(node_path_1.default.resolve(dir))?.deref();
    if (!manager)
        return;
    const info = node_path_1.default.join(dir, 'dislike', 'snapshotInfo.json');
    if (!node_fs_1.default.existsSync(info))
        return;
    manager.snapshotDataManage.snapshotInfo = JSON.parse(node_fs_1.default.readFileSync(info, 'utf8'));
    const latest = manager.snapshotDataManage.snapshotInfo.latest;
    if (latest)
        manager.dislikeRules = JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.join(dir, 'dislike', 'snapshot', 'snapshot_' + latest), 'utf8'));
}
function commitRatingFiles(dir, changes) {
    recoverRatingTransaction(dir);
    const entries = [...changes].map(([file, after]) => ({ file: node_path_1.default.relative(dir, file), after, before: node_fs_1.default.existsSync(file) ? node_fs_1.default.readFileSync(file, 'utf8') : null }));
    if (!entries.length)
        return;
    const journal = node_path_1.default.join(dir, 'rating', 'transaction.json');
    replace(journal, JSON.stringify(entries));
    try {
        for (const entry of entries)
            replace(node_path_1.default.join(dir, entry.file), entry.after);
    }
    catch (error) {
        // Keep the journal if rollback itself fails; the next read completes the commit.
        for (const entry of entries)
            replace(node_path_1.default.join(dir, entry.file), entry.before);
        node_fs_1.default.unlinkSync(journal);
        throw error;
    }
    node_fs_1.default.unlinkSync(journal);
    if (entries.some(entry => entry.file.replaceAll('\\', '/') === 'dislike/snapshotInfo.json'))
        refreshLive(dir);
}
/** Pure identity normalization, shared by reads, linking and snapshot restore. */
function planRatingMigration(dir, data, catalog, tracks) {
    data.ratings ||= {};
    const registry = node_path_1.default.join(dir, 'subsonic-local-registry.json');
    const linked = tracks || (node_fs_1.default.existsSync(registry) ? Object.values(JSON.parse(node_fs_1.default.readFileSync(registry, 'utf8')).tracks || {}) : []);
    const aliases = new Map();
    for (const t of linked)
        if (t.id?.startsWith('local_') && /^(wy|tx|kw|kg|mg|bd)_/.test(t.platformId || ''))
            aliases.set(t.id, t.platformId);
    for (const [old, target] of aliases) {
        if (!data.ratings[target] && data.ratings[old]) {
            data.ratings[target] = data.ratings[old];
            if (data.ratingOrigins?.[old]) {
                data.ratingOrigins ||= {};
                data.ratingOrigins[target] = data.ratingOrigins[old];
            }
            if (data.ratingHistory?.[old]) {
                data.ratingHistory ||= {};
                data.ratingHistory[target] = data.ratingHistory[old];
            }
            catalog[target] = { ...(catalog[old] || {}), ...(catalog[target] || {}), id: target, source: target.split('_')[0] };
        }
        delete data.ratings[old];
        if (data.ratingOrigins)
            delete data.ratingOrigins[old];
        if (data.ratingHistory)
            delete data.ratingHistory[old];
        delete catalog[old];
    }
    const changes = new Map();
    const manager = live.get(node_path_1.default.resolve(dir))?.deref();
    const infoFile = node_path_1.default.join(dir, 'dislike', 'snapshotInfo.json');
    const info = manager?.snapshotDataManage.snapshotInfo || (node_fs_1.default.existsSync(infoFile) ? JSON.parse(node_fs_1.default.readFileSync(infoFile, 'utf8')) : null);
    if (info?.latest) {
        const source = manager?.dislikeRules || JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.join(dir, 'dislike', 'snapshot', 'snapshot_' + info.latest), 'utf8'));
        const rules = JSON.parse(JSON.stringify(source));
        let changed = false;
        for (const item of rules.dislikeList || [])
            for (const reason of [item.provenance, item.enrichedBy, ...(item.reasons || [])]) {
                if (reason && aliases.has(reason.ratingId)) {
                    reason.ratingId = aliases.get(reason.ratingId);
                    changed = true;
                }
            }
        if (changed) {
            const content = JSON.stringify(rules), id = (0, node_crypto_1.createHash)('md5').update(content).digest('hex');
            changes.set(node_path_1.default.join(dir, 'dislike', 'snapshot', 'snapshot_' + id), content);
            changes.set(infoFile, JSON.stringify({ ...info, latest: id, time: Date.now(), list: [...new Set([info.latest, ...(info.list || [])])].filter(x => x !== id && !(info.imported || []).includes(x)) }));
        }
    }
    return changes;
}
