import { handleLibrary } from './library.mjs';
import { createMetadataCache } from './metadata-cache.mjs';
import { chartUnavailable, filterChartResponse } from './chart-policy.mjs';
import { handlePlaylists } from './playlists.mjs';
import { handlePlayback } from './playback.mjs';
import { handleSubsonic } from './subsonic.mjs';
import { embeddedMusic, handleSso, musicAuthHeaders, ssoEnabled } from './sso.mjs';
import { enabledSources, setEnabledSources, testSources } from './sources.mjs';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname, extname } from 'node:path';
const root = dirname(fileURLToPath(import.meta.url));
const metadataCache = createMetadataCache();
const upstream = process.env.LEGACY_MUSIC_ORIGIN || 'http://127.0.0.1:19527';
const allowedGet = /^\/api\/(?:music\/(?:search|lyric|pic|songList(?:\/\w+)?|leaderboard(?:\/\w+)?)|user\/list)$/;
const allowedPost = /^\/api\/music\/(?:auth|auth\/logout|url)$/;
// 家庭版：自有域名名单从 PIG_OWNED_HOSTS 读（本部署对外域名，防自指回环）；
// 生产域名与 IP 已全部移除，SSRF/自指防护保留。
const ownedHosts = new Set(['localhost', '::1', ...(process.env.PIG_OWNED_HOSTS || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean)]);
const serviceKey = process.env.TING_ACCESS_TOKEN || '';
const serviceAuth = req => serviceKey && req.headers.authorization === 'Bearer ' + serviceKey;
const types = {
  '.webmanifest': 'application/manifest+json',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff'
};
const json = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8'
  });
  res.end(JSON.stringify(data));
};
createServer({
  requestTimeout: 20000
}, async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/listen-api/')) {
      if (!embeddedMusic(req)) return json(res, 404, {
        error: '页面不存在'
      });
      url.pathname = '/api/' + url.pathname.slice('/listen-api/'.length);
    }
    if (url.pathname.startsWith('/listen/')) {
      if (!embeddedMusic(req)) return json(res, 404, {
        error: '页面不存在'
      });
      url.pathname = '/music/' + url.pathname.slice('/listen/'.length);
    }
    if (await handleSubsonic(req, res, url)) return;
    if (await handleSso(req, res, url)) return;
    if (await handlePlayback(req, res, url)) return;
    if (await handlePlaylists(req, res, url)) return;
    if (await handleLibrary(req, res, url)) return;
    if (url.pathname === '/health') return json(res, 200, {
      ok: true,
      mode: 'music-preview',
      mediaRelay: false
    });
    // 音乐五源开关：公开读取启用列表；改动与测试仅限 accounts 后台（服务令牌）。
    if (url.pathname === '/api/music/sources' && req.method === 'GET') return json(res, 200, {
      sources: await enabledSources()
    });
    if (url.pathname === '/api/music/sources' && req.method === 'POST') {
      if (!serviceAuth(req)) return json(res, 401, {
        error: '服务未授权'
      });
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 16384) return json(res, 413, {
          error: '请求过大'
        });
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks));
      return json(res, 200, {
        sources: await setEnabledSources(data.sources)
      });
    }
    if (url.pathname === '/api/music/source-test' && req.method === 'POST') {
      if (!serviceAuth(req)) return json(res, 401, {
        error: '服务未授权'
      });
      const username = typeof req.headers['x-user-name'] === 'string' ? req.headers['x-user-name'].slice(0, 128) : '';
      const token = typeof req.headers['x-user-token'] === 'string' ? req.headers['x-user-token'].slice(0, 4096) : '';
      return json(res, 200, {
        results: await testSources({
          credentials: username && token ? {
            username,
            token
          } : null
        })
      });
    }
    if (url.pathname.startsWith('/api/')) {
      if (!(req.method === 'GET' && allowedGet.test(url.pathname)) && !(req.method === 'POST' && allowedPost.test(url.pathname))) return json(res, 404, {
        error: '展示版未开放此操作'
      });
      if (url.pathname === '/api/music/leaderboard/list' && chartUnavailable(url.searchParams.get('source'), url.searchParams.get('bangid'))) return json(res, 410, {
        error: '这个榜单暂时不可用，请选择其他榜单'
      });
      const source = url.searchParams.get('source');
      if (source && !(await enabledSources()).includes(source)) return json(res, 410, {
        error: '此音源已被机主关闭'
      });
      const cacheKey = url.pathname + url.search;
      const cached = metadataCache.get(req.method, cacheKey);
      if (cached) return json(res, 200, cached);
      const headers = {
        Accept: 'application/json'
      };
      const needsAccount = url.pathname === '/api/music/url' || url.pathname.startsWith('/api/user/') || url.pathname.startsWith('/api/custom-source/') || url.pathname.includes('auth/verify');
      if (ssoEnabled && url.pathname === '/api/music/auth') return json(res, 409, {
        error: '请使用顶部的统一账号登录'
      });
      if (ssoEnabled && needsAccount) {
        try {
          Object.assign(headers, await musicAuthHeaders(req));
        } catch (e) {
          return json(res, e.status || 503, {
            error: e.message
          });
        }
      }
      if (!ssoEnabled) for (const name of ['content-type', 'cookie', 'x-user-name', 'x-user-token', 'x-user-password']) if (req.headers[name]) headers[name] = req.headers[name];
      let body;
      if (req.method === 'POST') {
        headers['Content-Type'] = 'application/json';
        if (req.headers.origin && !['http://' + req.headers.host, 'https://' + req.headers.host].includes(req.headers.origin)) return json(res, 403, {
          error: '请从当前页面提交'
        });
        const chunks = [];
        let bytes = 0;
        for await (const c of req) {
          bytes += c.length;
          if (bytes > 16384) return json(res, 413, {
            error: '请求过大'
          });
          chunks.push(c);
        }
        body = Buffer.concat(chunks);
        if (url.pathname === '/api/music/auth' && JSON.parse(body).mode === 'player') return json(res, 403, {
          error: '请使用自己的音乐账号登录'
        });
      }
      // Only JSON metadata is accepted. Do not follow redirects or pipe arbitrary upstream bodies.
      const r = await fetch(upstream + url.pathname + url.search, {
        method: req.method,
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(15000)
      });
      if (!r.headers.get('content-type')?.includes('application/json')) {
        await r.body?.cancel();
        return json(res, 502, {
          error: '源服务未返回有效数据'
        });
      }
      const reader = r.body.getReader();
      const chunks = [];
      let size = 0;
      for (;;) {
        const {
          done,
          value
        } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 2000000) {
          await reader.cancel();
          return json(res, 502, {
            error: '数据过大'
          });
        }
        chunks.push(value);
      }
      let data = JSON.parse(Buffer.concat(chunks));
      if (r.ok && url.pathname === '/api/music/leaderboard/boards') data = filterChartResponse(url.searchParams.get('source'), data);
      if (url.pathname === '/api/music/config') data = {
        ...data,
        'player.name': '小猪音乐',
        'user.enablePublicNonAdminServerCache': false,
        'user.enablePublicNonAdminLocalMusic': false
      };
      if (url.pathname === '/api/music/url' && data.url) {
        let target;
        try {
          target = new URL(data.url);
        } catch {
          return json(res, 409, {
            error: '此音源需要中转，请选择其他直连线路'
          });
        }
        if (!['http:', 'https:'].includes(target.protocol) || ownedHosts.has(target.hostname) || target.hostname === String(req.headers.host || '').split(':')[0].toLowerCase()) return json(res, 409, {
          error: '此音源需要中转，请选择其他直连线路'
        });
      }
      const cookies = r.headers.getSetCookie();
      if (!ssoEnabled && cookies.length) res.setHeader('Set-Cookie', cookies);
      if (r.ok) metadataCache.set(req.method, cacheKey, data);
      return json(res, r.status, data);
    }
    if (!['GET', 'HEAD'].includes(req.method)) return json(res, 404, {
      error: '页面不存在'
    });
    if (url.pathname === '/') {
      res.writeHead(302, {
        Location: '/music/'
      });
      return res.end();
    }
    const pathname = url.pathname === '/music/' ? '/music/index.html' : decodeURIComponent(url.pathname);
    const file = resolve(root, '.' + pathname);
    if (!file.startsWith(resolve(root, 'music') + '/')) return json(res, 404, {
      error: '页面不存在'
    });
    const type = types[extname(file)];
    if (!type) return json(res, 404, {
      error: '页面不存在'
    });
    const info = await stat(file);
    if (!info.isFile() || info.size > 3000000) return json(res, 404, {
      error: '页面不存在'
    });
    let b = await readFile(file);
    if (embeddedMusic(req) && extname(file) === '.html') b = Buffer.from(b.toString().replaceAll('href="/music/"', 'href="/listen/"'));
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': b.length
    });
    res.end(req.method === 'HEAD' ? undefined : b);
  } catch {
    json(res, 502, {
      error: '暂时无法加载，请稍后重试'
    });
  }
}).listen(Number(process.env.MUSIC_PREVIEW_PORT || 18790), process.env.MUSIC_PREVIEW_HOST || '0.0.0.0', () => console.log('Music gateway ready'));
