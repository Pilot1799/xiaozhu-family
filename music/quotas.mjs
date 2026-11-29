export const PLAYLIST_LIMIT = 30,
  SONG_LIMIT = 1000;
export const quotaInfo = {
  playlists: PLAYLIST_LIMIT,
  songsPerPlaylist: SONG_LIMIT,
  includesBuiltIn: true
};
const locks = new Map(),
  queued = new Map();
export async function acquireLibraryMutation(user) {
  const count = queued.get(user) || 0;
  if (count >= 8) throw Object.assign(new Error('操作较多，请稍后再试'), {
    status: 429
  });
  queued.set(user, count + 1);
  const previous = locks.get(user) || Promise.resolve();
  let done;
  const gate = new Promise(resolve => {
    done = resolve;
  });
  const tail = previous.then(() => gate);
  locks.set(user, tail);
  await previous;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    done();
    const n = queued.get(user) - 1;
    if (n) queued.set(user, n);else queued.delete(user);
    if (locks.get(user) === tail) locks.delete(user);
  };
}
export async function withLibraryMutation(user, action) {
  const release = await acquireLibraryMutation(user);
  try {
    return await action();
  } finally {
    release();
  }
}
const invalid = message => Object.assign(new Error(message), {
  status: 409
});
export function checkNewPlaylist(count) {
  if (count >= PLAYLIST_LIMIT) throw invalid('每个账号最多 30 个歌单，请先删除不需要的歌单');
}
export async function checkPlaylistSlot(lists,hiddenBuiltins,target=null) {
  if (lists.length<PLAYLIST_LIMIT)return;
  const hidden=new Set(await hiddenBuiltins());
  const visible=lists.filter(list=>!hidden.has(list.id)||Number(list.songCount)>0);
  if (target && visible.some(list=>list.id===target))return;
  checkNewPlaylist(visible.length);
}
export function checkSongGrowth(before, after) {
  if (after > SONG_LIMIT && after > before) throw invalid(`每个歌单最多 1000 首；当前 ${before} 首，本次添加后 ${after} 首。请减少添加数量或先移除歌曲`);
}
export function values(params, key) {
  return [...new Set(params.getAll(key).flatMap(v => v.split(',')).map(v => v.trim()).filter(Boolean))];
}
export const isOwnedList = id => !['local-library', 'custom-library'].includes(id) && !/^(lb_|pl_|rating_)/.test(id);
export function directoryLists(rows) {
  const map = new Map(rows.filter(p => isOwnedList(p.id)).map(p => [p.id, p]));
  for (const id of ['default', 'love']) if (!map.has(id)) map.set(id, {
    id,
    songCount: 0
  });
  return [...map.values()];
}
export async function readNative(method, params, {
  fetcher = fetch,
  headers = {}
} = {}) {
  const p = new URLSearchParams();
  for (const key of ['u', 'p', 't', 's', 'v', 'c', 'id']) if (params.has(key)) p.set(key, params.get(key));
  p.set('f', 'json');
  const r = await fetcher((process.env.LEGACY_MUSIC_ORIGIN || 'http://127.0.0.1:19527') + '/rest/' + method + '.view?' + p, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok || !r.headers.get('content-type')?.includes('json')) {
    await r.body?.cancel();
    throw new Error('暂时无法核实歌单容量，请重试');
  }
  let size = 0;
  const parts = [];
  for await (const part of r.body) {
    size += part.length;
    if (size > 2000000) throw new Error('歌单数据过大');
    parts.push(part);
  }
  const result = JSON.parse(Buffer.concat(parts))['subsonic-response'];
  if (result?.status !== 'ok') throw new Error('暂时无法核实歌单容量，请重试');
  return result;
}
export async function readDirectory(params, options) {
  const result = await readNative('getPlaylists', params, options);
  if (!Array.isArray(result.playlists?.playlist)) throw new Error('歌单目录暂不可用');
  return directoryLists(result.playlists.playlist);
}
export async function guardNativeMutation(method, params, options = {}) {
  if (method === 'savePlayQueue') {
    if (values(params, 'id').length > 1000) throw invalid('当前播放队列最多 1000 首');
    return;
  }
  if (!['createPlaylist', 'updatePlaylist', 'star'].includes(method)) return;
  if (method === 'star' && (params.has('albumId') || params.has('artistId'))) {
    const data = (await readNative('getStarred2', params, options)).starred2 || {};
    for (const [param, field] of [['albumId', 'album'], ['artistId', 'artist']]) {
      const existing = new Set((data[field] || []).map(x => x.id));
      const next = new Set([...existing, ...values(params, param)]);
      checkSongGrowth(existing.size, next.size);
    }
    if (!values(params, 'id').length) return;
  }
  const lists = await readDirectory(params, options);
  if (method === 'createPlaylist') {
    // This source implements create as new, even when a client supplies playlistId.
    if (params.has('playlistId')) throw invalid('修改已有歌单请使用 updatePlaylist');
    await checkPlaylistSlot(lists,options.hiddenBuiltins||(()=>[]));
    checkSongGrowth(0, values(params, 'songId').length);
    return;
  }
  const id = method === 'star' ? 'love' : params.get('playlistId');
  if (!id || !isOwnedList(id)) throw invalid('此歌单不能修改');
  const list = lists.find(p => p.id === id);
  if (!list) throw invalid('这个歌单不存在');
  const add = values(params, method === 'star' ? 'id' : 'songIdToAdd');
  if (!add.length) return; // Removing or renaming an old oversized list remains possible.
  if (id==='default'||id==='love') await checkPlaylistSlot(lists,options.hiddenBuiltins||(()=>[]),id);
  const query = new URLSearchParams(params);
  query.set('id', id);
  const detail = (await readNative('getPlaylist', query, options)).playlist;
  if (!detail || !Array.isArray(detail.entry) && Number(detail.songCount) !== 0) throw new Error('暂时无法核实歌曲数量');
  const entries = detail.entry || [],
    oldIds = new Set(entries.map(s => s.id));
  const removed = new Set(method === 'star' ? [] : values(params, 'songIdToRemove').filter(v => oldIds.has(v)));
  if (method === 'updatePlaylist') for (const raw of values(params, 'songIndexToRemove')) {
    const i = Number(raw);
    if (!Number.isInteger(i) || i < 0 || i >= entries.length) throw invalid('移除歌曲的位置无效');
    removed.add(entries[i].id);
  }
  const added = add.filter(v => !oldIds.has(v) || removed.has(v));
  // Directory counts include songs hidden by client filters. Do not undercount those.
  checkSongGrowth(Number(list.songCount), Number(list.songCount) - removed.size + added.length);
}
