import { quotaInfo } from './quotas.mjs';
import { musicProfile, headersForMusicProfile } from './sso.mjs';
import { createLibraryStore } from './library-store.mjs';
const upstream = process.env.LEGACY_MUSIC_ORIGIN || 'http://127.0.0.1:19527';
let store;
export const getLibraryStore = () => store || (store = createLibraryStore(process.env.MUSIC_LIBRARY_DB || '/var/lib/music-preview/library.sqlite'));
export async function invalidateLibrary(user) {
  await (await getLibraryStore()).invalidate(user);
}
export async function loadLibrary(headers) {
  const r = await fetch(upstream + '/api/user/list', {
    headers,
    signal: AbortSignal.timeout(18000)
  });
  if (!r.ok) throw Object.assign(new Error('歌单服务暂时没有响应，请稍后重试'), {
    status: 503
  });
  const text = await r.text();
  if (text.length > 12000000) throw new Error('歌单数据过大');
  const data = JSON.parse(text);
  if (!Array.isArray(data.defaultList) || !Array.isArray(data.userList)) throw new Error('歌单数据暂不可用');
  return data;
}
export async function handleLibrary(req, res, url) {
  if (!['/api/pig/library', '/api/pig/library/items'].includes(url.pathname)) return false;
  const json = (code, data) => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store'
    });
    res.end(JSON.stringify(data));
  };
  try {
    if (req.method !== 'GET') {
      json(405, {
        error: '请求方式不支持'
      });
      return true;
    }
    const bootstrap = url.pathname === '/api/pig/library' && url.searchParams.get('bootstrap') === '1';
    const profile = await musicProfile(req);
    const viewer = {displayName: profile.displayName, active: Boolean(profile.active)};
    if (bootstrap && !viewer.active) {
      json(200, {viewer, lists: []});
      return true;
    }
    const headers = headersForMusicProfile(profile),
      user = headers['x-user-name'],
      db = await getLibraryStore();
    if (url.searchParams.get('refresh') === '1') await db.force(user, async () => await loadLibrary(headers));else await db.ensure(user, async () => await loadLibrary(headers));
    let data;
    if (url.pathname.endsWith('/items')) {
      const read = () => db.items(user, url.searchParams.get('id') || '', Number(url.searchParams.get('page') || 1), Number(url.searchParams.get('limit') || 100), url.searchParams.has('offset') ? Number(url.searchParams.get('offset')) : null);
      data=await read();
      // Old cache rows have playback IDs only. Import the original membership IDs before editing them.
      if (data?.list.some(track=>!Object.hasOwn(track,'libraryEntryId'))) {
        await db.force(user,()=>loadLibrary(headers));
        data=await read();
      }
    } else data={...(await db.lists(user)),limits:quotaInfo,...(bootstrap ? {viewer} : {})};
    json(data ? 200 : 404, data || {
      error: '歌单不存在'
    });
  } catch (e) {
    json(e.status || 503, {
      error: e.message || '暂时无法读取歌单'
    });
  }
  return true;
}
