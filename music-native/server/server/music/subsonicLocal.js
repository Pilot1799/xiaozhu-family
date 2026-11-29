"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.localRatingId = exports.getLocalScanStatus = exports.isLocalEntity = exports.isLocalSong = void 0;
exports.readLocalState = readLocalState;
exports.editLocalState = editLocalState;
exports.localFile = localFile;
exports.getLocalTracks = getLocalTracks;
exports.findLocalTrack = findLocalTrack;
exports.localMusic = localMusic;
exports.localSong = localSong;
exports.localAlbums = localAlbums;
exports.localArtists = localArtists;
exports.localLyrics = localLyrics;
exports.localCover = localCover;
exports.serveLocalTrack = serveLocalTrack;
exports.mergeLocalPlaylist = mergeLocalPlaylist;
exports.invalidateLocalCatalog = invalidateLocalCatalog;
exports.updateLocalTrackLink = updateLocalTrackLink;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const user_1 = require("../../user/index.js");
const fileCache_1 = require("./fileCache");
const customMusicManager_1 = require("./customMusicManager");
const cacheBrowseLocation_1 = require("./cacheBrowseLocation");
const { MusicTagger } = require('music-tag-native');
const hash = (value) => node_crypto_1.default.createHash('sha256').update(value).digest('hex').slice(0, 32);
const isLocalSong = (id) => id.startsWith('local_');
exports.isLocalSong = isLocalSong;
const isLocalEntity = (id) => /^(local_|lalb_|lart_)/.test(id);
exports.isLocalEntity = isLocalEntity;
const mime = { mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', mp4: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', ape: 'audio/x-ape' };
const locks = new Map();
const catalogRevisions = new Map();
const catalogs = new Map();
const scans = new Map();
const pending = new Map();
function userFile(user, name) {
    return node_path_1.default.join(global.lx.userPath, (0, user_1.getUserDirname)(user), name);
}
function read(file, fallback) {
    try {
        return JSON.parse(node_fs_1.default.readFileSync(file, 'utf8'));
    }
    catch (err) {
        if (err.code === 'ENOENT')
            return fallback;
        throw err; // Never overwrite corrupt user state with an empty library.
    }
}
function write(file, data) {
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(file), { recursive: true });
    const tmp = `${file}.${node_crypto_1.default.randomUUID()}.tmp`;
    node_fs_1.default.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    node_fs_1.default.renameSync(tmp, file);
}
function readLocalState(user) {
    return read(userFile(user, 'subsonic-local-state.json'), { playlists: {}, starred: {} });
}
async function editLocalState(user, fn) {
    const previous = locks.get(user) || Promise.resolve();
    const next = previous.catch(() => { }).then(async () => {
        const state = readLocalState(user);
        const result = await fn(state);
        write(userFile(user, 'subsonic-local-state.json'), state);
        return result;
    });
    locks.set(user, next);
    try {
        return await next;
    }
    finally {
        if (locks.get(user) === next)
            locks.delete(user);
    }
}
/** Resolve symlinks as well as '..'; every access stays within the selected root. */
function localFile(track) {
    try {
        const root = node_fs_1.default.realpathSync(track.root);
        const file = node_fs_1.default.realpathSync(node_path_1.default.resolve(root, track.filename));
        const relative = node_path_1.default.relative(root, file);
        if (!relative || relative === '..' || relative.startsWith(`..${node_path_1.default.sep}`) || node_path_1.default.isAbsolute(relative))
            return null;
        return node_fs_1.default.statSync(file).isFile() ? file : null;
    }
    catch {
        return null;
    }
}
const duration = (value) => {
    const parts = String(value || '0').split(':').map(Number);
    return parts.every(Number.isFinite) ? parts.reduce((a, b) => a * 60 + b, 0) : 0;
};
/** Main roots follow persistent user settings; browsing overrides never affect this catalog. */
const customScanTimes = new Map();
function getLocalTracks(user, force = false, browseLocation, customIndexOnly = false) {
    return (0, cacheBrowseLocation_1.withCacheBrowseLocation)('/rest/', () => {
        const location = browseLocation || (0, fileCache_1.getUserCacheLocation)(user);
        const custom = (0, customMusicManager_1.getCustomMusicDir)(user);
        const key = JSON.stringify([catalogRevisions.get(user) || 0, location, custom, (0, fileCache_1.getCacheDir)(user, false, location), (0, fileCache_1.getCacheDir)(user, true, location)]);
        const cached = catalogs.get(user);
        if (!force && cached?.key === key && Date.now() - cached.at < 30_000)
            return Promise.resolve(cached.tracks);
        const pendingKey = `${user}:${key}`;
        const existing = pending.get(pendingKey);
        if (existing)
            return existing;
        const task = (0, cacheBrowseLocation_1.withCacheBrowseLocation)(`/api/music/cache/list?browseLocation=${location}`, async () => {
            scans.set(user, { scanning: true, count: cached?.tracks.length || 0 });
            try {
                if (force)
                    await (0, fileCache_1.syncCacheIndex)(user);
                const items = (await (0, fileCache_1.getCacheList)(user)).map(item => ({
                    item, root: (0, fileCache_1.getCacheDir)(user, item.folder === 'music', location),
                }));
                if (custom) {
                    const lastScan = customScanTimes.get(user);
                    // Catalog expiry must not scan the entire custom directory every 30 seconds.
                    // Retain periodic discovery of externally changed files; explicit scans bypass it.
                    const shouldScan = !customIndexOnly && (force || lastScan?.root !== custom || Date.now() - lastScan.at >= 5 * 60_000);
                    const customItems = shouldScan ? await (0, customMusicManager_1.syncCustomIndex)(user) : await (0, customMusicManager_1.getCustomMusicList)(user);
                    if (shouldScan)
                        customScanTimes.set(user, { root: custom, at: Date.now() });
                    for (const item of customItems)
                        items.push({ item, root: custom });
                    if ((0, customMusicManager_1.getCustomMusicDir)(user) !== custom)
                        throw new Error('Custom music directory changed during scan; retry the request');
                }
                const file = userFile(user, 'subsonic-local-registry.json');
                const registry = read(file, { tracks: {} });
                const tracks = [];
                const seen = new Set();
                for (const { item, root } of items) {
                    const resolved = localFile({ root, filename: item.filename });
                    if (!resolved || seen.has(resolved))
                        continue;
                    seen.add(resolved);
                    const old = registry.tracks[resolved];
                    let track;
                    const rawPlatformId = item.source === 'tx' ? item.songmid || item.id : item.id || item.songmid;
                    const platformId = ['wy', 'tx', 'kw', 'kg', 'mg', 'bd'].includes(item.source) && rawPlatformId ? (String(rawPlatformId).startsWith(item.source + '_') ? String(rawPlatformId) : `${item.source}_${rawPlatformId}`) : undefined;
                    if (old && old.mtime === item.mtime && old.size === item.size) {
                        track = { ...old, root, filename: item.filename, platformId };
                    }
                    else {
                        track = {
                            id: old?.id || `local_${node_crypto_1.default.randomUUID()}`, root, filename: item.filename,
                            size: item.size, mtime: item.mtime, title: item.name, artist: item.singer || '未知歌手',
                            album: item.album || '未知专辑', albumArtist: item.singer || '未知歌手',
                            albumId: '', artistId: '', duration: duration(item.interval), suffix: item.ext,
                            contentType: mime[item.ext] || 'application/octet-stream', bitRate: item.bitrate || 0,
                            samplingRate: item.sampleRate || 0, bitDepth: item.bitDepth || 0,
                            track: 0, discNumber: 0, year: 0, genre: '', platformId,
                        };
                        let tag;
                        try {
                            tag = new MusicTagger();
                            tag.loadPath(resolved);
                            track.title = tag.title || track.title;
                            track.artist = tag.artist || track.artist;
                            track.album = tag.album || track.album;
                            track.duration = tag.duration ? tag.duration / 1000 : track.duration;
                            track.bitRate = tag.bitRate || track.bitRate;
                            track.samplingRate = tag.sampleRate || track.samplingRate;
                            track.bitDepth = tag.bitDepth || track.bitDepth;
                            track.albumArtist = tag.albumArtist || track.artist;
                            track.track = tag.trackNumber || 0;
                            track.discNumber = tag.discNumber || 0;
                            track.year = tag.year || 0;
                            track.genre = tag.genre || '';
                        }
                        catch { /* Existing scanner metadata remains usable. */ }
                        finally {
                            tag?.dispose();
                        }
                    }
                    track.artistId = `lart_${hash(track.albumArtist.trim().toLowerCase())}`;
                    // Keep editions in different directories separate, including unknown albums.
                    track.albumId = `lalb_${hash(JSON.stringify([node_path_1.default.dirname(resolved), track.album, track.albumArtist]))}`;
                    registry.tracks[resolved] = track;
                    tracks.push(track);
                }
                require('../rating/ratingService').migrateLinkedRatings(user, undefined, tracks);
                write(file, registry);
                catalogs.set(user, { key, tracks, at: Date.now() });
                scans.set(user, { scanning: false, count: tracks.length });
                return tracks;
            }
            catch (err) {
                scans.set(user, { scanning: false, count: cached?.tracks.length || 0, error: err.message });
                throw err;
            }
            finally {
                pending.delete(pendingKey);
            }
        });
        pending.set(pendingKey, task);
        return task;
    });
}
const getLocalScanStatus = (user) => scans.get(user) || { scanning: false, count: 0 };
exports.getLocalScanStatus = getLocalScanStatus;
async function findLocalTrack(user, id) {
    return (await getLocalTracks(user)).find(track => track.id === id);
}
function localMusic(track) {
    return { id: track.id, name: track.title, singer: track.artist, source: 'local', interval: String(track.duration),
        meta: { albumName: track.album, localTrack: track } };
}
function localSong(track, user, state = readLocalState(user)) {
    const { root, filename, platformId, mtime, ...data } = track;
    return { ...data, duration: Math.floor(track.duration), name: track.title, parent: track.albumId, isDir: false, isVideo: false, type: 'music',
        coverArt: track.id, path: filename.replace(/\\/g, '/'), created: new Date(mtime).toISOString(),
        comment: platformId ? 'NAS 本地 · 已关联在线平台' : 'NAS 本地 · 未关联在线平台',
        lxStorage: 'local', lxLinked: !!platformId,
        ...(state.starred[track.id] ? { starred: state.starred[track.id] } : {}),
    };
}
function localAlbums(tracks) {
    const groups = new Map();
    for (const track of tracks) {
        if (!groups.has(track.albumId))
            groups.set(track.albumId, []);
        groups.get(track.albumId).push(track);
    }
    return [...groups].map(([id, songs]) => ({ id, name: songs[0].album, title: songs[0].album,
        artist: songs[0].albumArtist, artistId: songs[0].artistId, coverArt: songs[0].id,
        songCount: songs.length, duration: Math.floor(songs.reduce((n, t) => n + t.duration, 0)),
        year: songs[0].year, genre: songs[0].genre, isDir: true,
        created: new Date(songs.reduce((time, t) => Math.max(time, t.mtime), 0)).toISOString(),
    }));
}
function localArtists(tracks) {
    const groups = new Map();
    for (const track of tracks) {
        if (!groups.has(track.artistId))
            groups.set(track.artistId, []);
        groups.get(track.artistId).push(track);
    }
    return [...groups].map(([id, songs]) => ({ id, name: songs[0].albumArtist,
        albumCount: new Set(songs.map(t => t.albumId)).size, songCount: songs.length, coverArt: songs[0].id }));
}
function localLyrics(track) {
    const file = localFile(track);
    if (!file)
        return '';
    const lyric = track.filename.replace(/\.[^.]+$/, '.lrc');
    const lyricFile = localFile({ root: track.root, filename: lyric });
    if (lyricFile) {
        const text = node_fs_1.default.readFileSync(lyricFile, 'utf8').replace(/^\uFEFF/, '');
        if (text.trim())
            return text;
    }
    let tag;
    try {
        tag = new MusicTagger();
        tag.loadPath(file);
        return tag.lyrics || '';
    }
    catch {
        return '';
    }
    finally {
        tag?.dispose();
    }
}
function localCover(track) {
    const file = localFile(track);
    if (!file)
        return null;
    let tag;
    try {
        tag = new MusicTagger();
        tag.loadPath(file);
        const picture = tag.pictures?.find((p) => p.data?.length);
        if (picture)
            return { data: Buffer.from(picture.data), mime: picture.mimeType || 'image/jpeg' };
    }
    catch { /* Try an adjacent cover image. */ }
    finally {
        tag?.dispose();
    }
    for (const name of ['cover.jpg', 'folder.jpg', 'cover.png', 'folder.png']) {
        const cover = localFile({ root: track.root, filename: node_path_1.default.join(node_path_1.default.dirname(track.filename), name) });
        if (cover)
            return { data: node_fs_1.default.readFileSync(cover), mime: name.endsWith('.png') ? 'image/png' : 'image/jpeg' };
    }
    return null;
}
function serveLocalTrack(req, res, track, download) {
    const file = localFile(track);
    if (!file) {
        res.writeHead(404);
        res.end();
        return;
    }
    const size = node_fs_1.default.statSync(file).size;
    let start = 0, end = size - 1;
    if (req.headers.range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        if (match && (match[1] || match[2])) {
            if (!match[1])
                start = Math.max(0, size - Number(match[2]));
            else {
                start = Number(match[1]);
                if (match[2])
                    end = Math.min(end, Number(match[2]));
            }
        }
        else
            start = -1;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) {
            res.writeHead(416, { 'Content-Range': `bytes */${size}` });
            res.end();
            return;
        }
    }
    if (download)
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(node_path_1.default.basename(file))}`);
    res.setHeader('Content-Type', track.contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', Math.max(0, end - start + 1));
    if (req.headers.range)
        res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.statusCode = req.headers.range ? 206 : 200;
    if (req.method === 'HEAD' || size === 0) {
        res.end();
        return;
    }
    const stream = node_fs_1.default.createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
}
/** Preserve local entries when the online playlist is replaced; append newly synced online IDs. */
function mergeLocalPlaylist(online, overlay) {
    if (!overlay)
        return online;
    if (overlay.standalone)
        return overlay.ids;
    const present = new Set(online);
    const ids = overlay.ids.filter(id => (0, exports.isLocalSong)(id) || present.has(id));
    const seen = new Set(ids);
    return [...ids, ...online.filter(id => !seen.has(id))];
}
/** 关联后评分以在线身份为准；未关联时保留本地身份。 */
const localRatingId = (track) => track.platformId || track.id;
exports.localRatingId = localRatingId;
function invalidateLocalCatalog(user) { catalogs.delete(user); catalogRevisions.set(user, (catalogRevisions.get(user) || 0) + 1); }
/** 缓存关联可能改名；保留原本地ID和旧定位别名，读取评分时仍以最新在线ID为准。 */
function updateLocalTrackLink(user, root, oldFilename, filename, platformId) {
    const file = userFile(user, 'subsonic-local-registry.json');
    const registry = read(file, { tracks: {} });
    const actualRoot = node_fs_1.default.realpathSync(root);
    const oldPath = node_path_1.default.resolve(actualRoot, oldFilename);
    const newPath = localFile({ root, filename });
    if (!newPath || !oldPath.startsWith(actualRoot + node_path_1.default.sep))
        throw new Error('Invalid local rating relocation');
    const previous = registry.tracks[oldPath];
    if (previous) {
        const track = { ...previous, root: actualRoot, filename, platformId };
        for (const [key, item] of Object.entries(registry.tracks))
            if (item.id === track.id)
                registry.tracks[key] = track;
        registry.tracks[newPath] = track;
        write(file, registry);
    }
    invalidateLocalCatalog(user);
}
