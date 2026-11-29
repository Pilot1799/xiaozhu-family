import { musicAuthHeaders } from './sso.mjs';
import { plainSong, SOURCES } from './music/music-core.mjs';
import { directTarget } from './subsonic.mjs';
const origin = process.env.LEGACY_MUSIC_ORIGIN || 'http://127.0.0.1:19527';
const json = (res, status, value) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(value));
};
export async function handlePlayback(req, res, url, {
  fetcher = fetch,
  authorize = musicAuthHeaders
} = {}) {
  if (url.pathname !== '/api/music/url') return false;
  try {
    if (req.method !== 'POST') throw Object.assign(Error('请求方式不支持'), {
      status: 405
    });
    if (!['https://' + req.headers.host, 'http://' + req.headers.host].includes(req.headers.origin)) throw Object.assign(Error('请从当前页面播放'), {
      status: 403
    });
    const headers = await authorize(req);
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64000) throw Error('歌曲信息过大');
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks));
    const song = plainSong(data.songInfo || {});
    if (!SOURCES.includes(song.source) || !song.songmid || song.songmid.length > 200 || typeof song.name !== 'string') throw Error('歌曲信息不完整');
    const params = new URLSearchParams({
      f: 'json',
      c: 'pig-web',
      v: '1.16.1',
      id: song.id,
      name: song.name.slice(0, 300),
      artist: String(song.singer).slice(0, 200),
      album: String(song.albumName).slice(0, 300),
      maxBitRate: '320',
      format: 'mp3'
    });
    if (/^\d{1,3}:[0-5]\d$/.test(song.interval || '')) params.set('interval', song.interval);
    if (song.source === 'mg') {
      const catalogId = song.copyrightId || song.meta?.copyrightId || '';
      if (/^[a-z0-9]{5,32}$/i.test(catalogId)) params.set('copyrightId', catalogId);
    }
    const response = await fetcher(origin + '/rest/stream.view?' + params, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(25000)
    });
    const target = directTarget(response.headers.get('location'));
    if (response.status >= 300 && response.status < 400 && target) {
      await response.body?.cancel();
      json(res, 200, {
        url: target,
        type: 'MP3'
      });
      return true;
    }
    const type = response.headers.get('content-type') || '';
    if (!type.includes('json')) {
      await response.body?.cancel();
      throw Error('这首歌暂时没有可用的直连线路');
    }
    const result = await response.json(),
      error = result['subsonic-response']?.error;
    if (error?.code === 40) throw Object.assign(Error('登录已失效，请重新验证账号'), {
      status: 401
    });
    throw Error('这首歌暂时没有可用线路，试试同名的其他版本');
  } catch (e) {
    json(res, e.status || 502, {
      error: e.message
    });
  }
  return true;
}
