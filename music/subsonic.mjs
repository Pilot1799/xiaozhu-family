import { acquireLibraryMutation, guardNativeMutation } from './quotas.mjs';
import { getLibraryStore, invalidateLibrary } from './library.mjs';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { central } from './sso.mjs';
const origin = process.env.LEGACY_MUSIC_ORIGIN || 'http://127.0.0.1:19527';
const allowed = new Set('ping getLicense getOpenSubsonicExtensions getMusicFolders getIndexes getMusicDirectory getArtists getArtist getAlbum getSong getAlbumList getAlbumList2 getRandomSongs getSongsByGenre getGenres search search2 search3 getPlaylists getPlaylist createPlaylist updatePlaylist deletePlaylist getStarred getStarred2 star unstar setRating scrobble getScanStatus getUser getCoverArt getAvatar getLyrics getLyricsBySongId getSimilarSongs getSimilarSongs2 getTopSongs getNowPlaying getPlayQueue savePlayQueue getBookmarks createBookmark deleteBookmark stream download'.split(' '));
const validated = new Map(),
  attempts = new Map();
const covers = new Map(),
  coverPending = new Map();
let coverBytes = 0;
const COVER_LIMIT = 16 * 1024 * 1024;
function keepCover(key, item) {
  const old = covers.get(key);
  if (old) {
    coverBytes -= old.data.length;
    covers.delete(key);
  }
  covers.set(key, item);
  coverBytes += item.data.length;
  while (coverBytes > COVER_LIMIT || covers.size > 256) {
    const first = covers.keys().next().value;
    coverBytes -= covers.get(first).data.length;
    covers.delete(first);
  }
  return item;
}
export function artworkType(data) {
  if (data.length >= 3 && data[0] === 255 && data[1] === 216 && data[2] === 255) return 'image/jpeg';
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (data.length >= 6 && /^GIF8[79]a$/.test(data.subarray(0, 6).toString())) return 'image/gif';
  if (data.length >= 12 && data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}
async function sendArtwork(req, res, params, fetcher, method) {
  const key = JSON.stringify([params.get('u'), method, params.get('id'), '240']);
  const existing = covers.get(key);
  let item = existing;
  if (!item || item.until < Date.now()) {
    let pending = coverPending.get(key);
    if (!pending) {
      pending = (async () => {
        try {
          if (params.get('id') !== 'logo') {
            const response = await fetcher(origin + '/rest/' + method + '.view?' + params, {
              redirect: 'manual',
              signal: AbortSignal.timeout(15000)
            });
            if (response.ok && /^image\//i.test(response.headers.get('content-type') || '')) {
              const data = await bounded(response, 1024 * 1024),
                type = artworkType(data);
              if (type) return keepCover(key, {
                data,
                type,
                source: true,
                until: Date.now() + 86400000
              });
            } else await response.body?.cancel();
          }
        } catch {/* A stale real image is preferable to a transient blank cover. */}
        if (existing?.source) return keepCover(key, {
          ...existing,
          until: Date.now() + 300000
        });
        return keepCover(key, {
          data: await readFile(new URL('./music/pig-icon.png', import.meta.url)),
          type: 'image/png',
          source: false,
          until: Date.now() + 60000
        });
      })().finally(() => coverPending.delete(key));
      coverPending.set(key, pending);
    }
    item = await pending;
  }
  res.writeHead(200, {
    'Content-Type': item.type,
    'Content-Length': item.data.length,
    'Cache-Control': item.source ? 'private, max-age=86400' : 'private, max-age=60',
    'X-Pig-Artwork': item.source ? 'source' : 'placeholder',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(item.data);
}
function reply(res, data, format = 'json') {
  const root = {
    status: 'failed',
    version: '1.16.1',
    type: 'xiaozhu-music',
    serverVersion: '1.0',
    error: {
      code: 40,
      message: data
    }
  };
  res.writeHead(200, {
    'Cache-Control': 'no-store',
    'Content-Type': format === 'json' ? 'application/json; charset=utf-8' : 'application/xml; charset=utf-8'
  });
  const escape = s => String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  })[c]);
  res.end(format === 'json' ? JSON.stringify({
    'subsonic-response': root
  }) : `<?xml version="1.0"?><subsonic-response xmlns="http://subsonic.org/restapi" status="failed" version="1.16.1"><error code="40" message="${escape(data)}"/></subsonic-response>`);
}
async function bounded(response, max) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > max) throw new Error('Response too large');
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks);
}
// 家庭版：只放行公网 HTTPS 直链；拒绝内网、本机自指与 PIG_OWNED_HOSTS 自有域名。
// 生产域名与 IP 已移除；机主自己配置的公网上游不受影响。
const ownedHosts = new Set(['localhost', '::1', ...(process.env.PIG_OWNED_HOSTS || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean)]);
export function directTarget(value) {
  try {
    const u = new URL(value),
      h = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.username || u.password || h === 'localhost' || h.endsWith('.local') || ownedHosts.has(h) || /^\[|^(?:127|10|0|169\.254|192\.168)\./.test(h) || /^172\.(?:1[6-9]|2\d|3[01])\./.test(h)) return null;
    return u.href;
  } catch {
    return null;
  }
}
async function authorize(params, req, fetcher) {
  const u = params.get('u') || '',
    p = params.get('p') || '',
    t = params.get('t') || '',
    s = params.get('s') || '';
  if (!u || u.length > 128 || p.length > 256 || s.length > 128 || !p && !/^[a-f0-9]{32}$/i.test(t)) throw new Error('请输入音乐账号和密码');
  const key = createHash('sha256').update(JSON.stringify([u, p, t, s])).digest('hex');
  if ((validated.get(key) || 0) > Date.now()) return;
  const ip = String(req.headers['x-real-ip'] || req.socket?.remoteAddress || 'local');
  let rate = attempts.get(ip);
  if (!rate || rate.until < Date.now()) rate = {
    count: 0,
    until: Date.now() + 60000
  };
  if (rate.count >= 30) throw new Error('验证过于频繁，请稍后重试');
  const auth = new URLSearchParams({
    u,
    f: 'json',
    v: '1.16.1',
    c: 'pig-gateway'
  });
  if (p) auth.set('p', p);else {
    auth.set('t', t);
    auth.set('s', s);
  }
  const response = await fetcher(origin + '/rest/ping.view?' + auth, {
    redirect: 'manual',
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
    await response.body?.cancel();
    throw new Error('音乐账号暂时无法验证');
  }
  if (JSON.parse(await bounded(response, 16000))['subsonic-response']?.status !== 'ok') {
    rate.count++;
    attempts.set(ip, rate);
    if (attempts.size > 1000) attempts.delete(attempts.keys().next().value);
    throw new Error('账号或密码不正确');
  }
  const rights = await central('/api/sso/music-client', {
    body: {
      username: u
    }
  });
  if (!rights.active) throw new Error(rights.needsLink ? '请先在小猪音乐网页登录一次，关联账号' : '账号已停用或登录已失效，请联系管理员');
  validated.set(key, Date.now() + 30000);
  while (validated.size > 500) validated.delete(validated.keys().next().value);
}
export async function handleSubsonic(req, res, url, fetcher = fetch) {
  if (!url.pathname.startsWith('/rest/')) return false;
  let params = new URLSearchParams(url.search),
    format = params.get('f') === 'json' ? 'json' : 'xml';
  let unlock,
    mutationUser,
    mutationSucceeded = false;
  try {
    if (req.method === 'POST') {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 64000) throw new Error('请求过大');
        chunks.push(chunk);
      }
      const body = new URLSearchParams(Buffer.concat(chunks).toString());
      for (const [key, value] of body) params.append(key, value);
    } else if (req.method !== 'GET') throw new Error('请求方式不支持');
    format = params.get('f') === 'json' ? 'json' : 'xml';
    let method = url.pathname.slice(6).replace(/\.view$/, '');
    if (!allowed.has(method)) throw new Error('此功能暂未开放');
    if (req.headers.origin && !['https://' + req.headers.host, 'http://' + req.headers.host].includes(req.headers.origin)) throw new Error('请从当前站点或音流使用此服务');
    await authorize(params, req, fetcher);
    if (['createPlaylist', 'updatePlaylist', 'deletePlaylist', 'star', 'unstar', 'savePlayQueue'].includes(method)) {
      mutationUser = params.get('u');
      unlock = await acquireLibraryMutation(mutationUser);
      await guardNativeMutation(method, params, {
        hiddenBuiltins:async ()=>(await getLibraryStore()).hiddenBuiltins(mutationUser),
        fetcher
      });
    }
    if (method === 'download') method = 'stream'; // Native downloads follow the same direct URL; no backend cache job.
    const media = method === 'stream';
    if (media) {
      params.set('maxBitRate', String(Math.min(Number(params.get('maxBitRate') || params.get('maxBitrate')) || 320, 320)));
      params.delete('maxBitrate');
      params.set('format', 'mp3');
    }
    if (method === 'getUser') params.set('username', params.get('u'));
    if (method === 'getCoverArt') params.set('size', '240');
    if (['getCoverArt', 'getAvatar'].includes(method)) {
      await sendArtwork(req, res, params, fetcher, method);
      return true;
    }
    const post = !media && (req.method === 'POST' || params.toString().length > 4000);
    const response = await fetcher(origin + '/rest/' + method + '.view' + (post ? '' : '?' + params), {
      ...(post ? {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: params.toString()
      } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(media ? 25000 : 20000)
    });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const target = directTarget(location);
      if (!target) throw new Error('当前线路不能直连播放');
      res.writeHead(302, {
        'Location': target,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer'
      });
      res.end();
      return true;
    }
    const type = response.headers.get('content-type') || '';
    if (media && !/json|xml/.test(type)) {
      await response.body?.cancel();
      throw new Error('此线路需要中转，已跳过');
    }
    const cover = ['getCoverArt', 'getAvatar'].includes(method) && /^image\/(jpeg|png|webp)/.test(type);
    if (!cover && !/json|xml/.test(type)) {
      await response.body?.cancel();
      throw new Error('音乐接口暂时无法响应');
    }
    let data = await bounded(response, cover ? 300000 : 2000000);
    if (!cover && type.includes('json')) {
      const parsed = JSON.parse(data);
      if (parsed['subsonic-response']) parsed['subsonic-response'].type = 'xiaozhu-music';
      data = Buffer.from(JSON.stringify(parsed));
    }
    if (mutationUser && response.ok) {
      const text = data.toString();
      mutationSucceeded = type.includes('json') ? JSON.parse(text)['subsonic-response']?.status === 'ok' : /status=["']ok["']/.test(text);
    }
    res.writeHead(response.status, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  } catch (e) {
    reply(res, e.message || '音乐服务暂不可用', format);
  } finally {
    try {
      if (mutationSucceeded) await invalidateLibrary(mutationUser);
    } catch {
      console.warn('Library cache invalidation deferred');
    } finally {
      unlock?.();
    }
  }
  return true;
}
