import http from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createLibrary, Failure } from './store.mjs';
const key = process.env.READ_ACCESS_TOKEN;
if (!key || key.length < 32) throw Error('READ_ACCESS_TOKEN missing');
const library = await createLibrary(process.env.READ_DB || '/var/lib/pig-reader/library.sqlite', key);
const engine = process.env.READ_ENGINE || 'http://127.0.0.1:1906';
const centralOrigin = process.env.HAPPY_INTERNAL_URL || 'http://127.0.0.1:18787';
const publicDir = new URL('./public/', import.meta.url);
const secure = process.env.READ_COOKIE_SECURE !== '0';
const cookieName = secure ? '__Host-pig_read_session' : 'pig_read_session';
const cookie = (token, age = 14 * 86400) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
const parseCookie = req => Object.fromEntries((req.headers.cookie || '').split(';').map(x => x.trim().split(/=(.*)/s)).filter(x => x[0]));
const reply = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
};
async function central(path, session, body) {
  let response;
  try {
    response = await fetch(centralOrigin + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + key,
        'X-Pig-Service': 'yue',
        'X-Pig-Session': session || '',
        Origin: process.env.PIG_PUBLIC_ORIGIN || centralOrigin,
        'Content-Type': 'application/json'
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000)
    });
  } catch {
    throw new Failure('账号服务暂时没有响应，请稍后重试', 503);
  }
  const data = await response.json();
  if (!response.ok) throw new Failure(data.error || '请重新登录', response.status);
  return data;
}
async function user(req, requireActive = true) {
  const cookies = parseCookie(req);
  const tokens = [cookies['__Host-pig_session'], cookies.pig_session, cookies[cookieName]].filter(Boolean);
  for (const token of tokens) {
    try {
      const u = await central('/api/sso/reader-session', token);
      if (requireActive && !u.active) throw new Failure('音乐或 TV 任一权限有效，即可阅读。请先开通或续期。', 403);
      return u;
    } catch (e) {
      if (e.status !== 401) throw e;
    }
  }
  throw new Failure('请先登录小猪账号', 401);
}
async function body(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (Buffer.byteLength(data) > 16000) throw new Failure('提交内容过大', 413);
  }
  try {
    return JSON.parse(data || '{}');
  } catch {
    throw new Failure('提交格式不正确');
  }
}
async function upstream(path, data) {
  const r = await fetch(engine + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json'
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(25000)
  }).catch(() => {
    throw new Failure('图书加载超时，请稍后重试', 503);
  });
  const d = await r.json();
  if (!r.ok || !d.ok) throw new Failure('这本书暂时无法打开，请稍后重试或搜索其他版本', 502);
  return d.data;
}
// 机主后台书源管理专用：把引擎的原始结果/错误带回来（错误说人话，不吞成通用提示）。
async function engineJson(path, data) {
  const r = await fetch(engine + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json'
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(30000)
  }).catch(() => {
    throw new Failure('阅读引擎暂时没有响应，请稍后重试', 503);
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || d.ok === false) throw new Failure(d?.error?.message || d?.message || '书源操作没有成功', 502);
  return d.data ?? d;
}
async function bodyLarge(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (Buffer.byteLength(data) > 2000000) throw new Failure('提交内容过大', 413);
  }
  try {
    return JSON.parse(data || '{}');
  } catch {
    throw new Failure('提交格式不正确');
  }
}
let running = 0;
const inflight = new Map(),
  queries = new Map(),
  limits = new Map();
async function deduplicated(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  if (running >= 6) throw new Failure('阅读请求较多，请稍后再试', 429);
  running++;
  const p = fn().finally(() => {
    inflight.delete(key);
    running--;
  });
  inflight.set(key, p);
  return p;
}
function throttle(owner, kind) {
  const k = owner + ':' + kind,
    now = Date.now(),
    last = limits.get(k) || [];
  const list = last.filter(t => now - t < 60000);
  if (list.length >= (kind === 'search' ? 12 : 150)) throw new Failure('操作稍快，请稍等片刻', 429);
  list.push(now);
  limits.set(k, list);
  if (limits.size > 2000) limits.delete(limits.keys().next().value);
}
async function book(id) {
  const entry = await library.get(id);
  const actual = await upstream('/api/books/resolve', entry.descriptor);
  return {
    entry,
    actual
  };
}
async function refreshRanks() {
  return await deduplicated('ranks', async () => {
    const groups = await upstream('/api/search/hot?limit=20&timeout=8000');
    const wanted = ['重磅推荐', '男生必读', '女生爱看', '玄幻奇幻', '科幻游戏', '仙侠武侠'];
    const data = {
      groups: groups.filter(g => g.ok && g.items?.length && wanted.includes(g.title)).sort((a, b) => wanted.indexOf(a.title) - wanted.indexOf(b.title)).map(g => ({
        title: g.title,
        items: g.items.slice(0, 20).map(b => ({
          ticket: library.ticket(b),
          name: b.name,
          author: b.author,
          cover: b.coverUrl || '',
          intro: (b.intro || '').slice(0, 180)
        }))
      }))
    };
    if (!data.groups.length) throw new Failure('榜单暂时没有更新，请稍后重试', 503);
    await library.cacheSave('ranks', data);
    return {
      ...data,
      updated: Date.now()
    };
  });
}
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (p === '/health') {
      reply(res, 200, {
        ok: true
      });
      return;
    }
    if (p === '/read') {
      res.writeHead(302, {
        Location: '/read/'
      });
      res.end();
      return;
    }
    if (p.startsWith('/read/api/')) {
      // 机主后台书源管理：只有 accounts 服务（持 READ_ACCESS_TOKEN）能调用，浏览器会话一律拒绝。
      if (p.startsWith('/read/api/admin/sources')) {
        if (req.headers.authorization !== 'Bearer ' + key) throw new Failure('服务未授权', 401);
        if (p === '/read/api/admin/sources' && req.method === 'GET') {
          const data = await engineJson('/api/sources?limit=200');
          const items = (data.items || []).map(s => ({
            id: s.id,
            name: s.bookSourceName || s.name || '',
            group: s.bookSourceGroup || s.group || '',
            enabled: s.enabled !== false && s.enabled !== 0,
            status: s.lastTestStatus || s.status || ''
          }));
          reply(res, 200, {
            items,
            total: data.total ?? items.length
          });
          return;
        }
        if (p === '/read/api/admin/sources/import' && req.method === 'POST') {
          const d = await bodyLarge(req);
          if (!d.text && !d.url) throw new Failure('请粘贴书源 JSON 或填写订阅地址');
          const r = await engineJson('/api/sources/import', {
            text: d.text || undefined,
            url: d.url || undefined
          });
          reply(res, 200, {
            added: r.added || 0,
            updated: r.updated || 0,
            skipped: r.skipped || 0,
            failed: Array.isArray(r.failed) ? r.failed.length : 0
          });
          return;
        }
        if (p === '/read/api/admin/sources/toggle' && req.method === 'POST') {
          const { id, enabled } = await body(req);
          if (!Number.isSafeInteger(id) || id < 1 || typeof enabled !== 'boolean') throw new Failure('书源设置无效');
          const result = await engineJson('/api/sources/batch', { ids: [id], patch: { enabled } });
          if (result.changed !== 1) throw new Failure('书源不存在', 404);
          reply(res, 200, { id, enabled });
          return;
        }
        if (p === '/read/api/admin/sources/delete' && req.method === 'POST') {
          const d = await body(req);
          const ids = (Array.isArray(d.ids) ? d.ids : []).map(Number).filter(Number.isFinite);
          if (!ids.length) throw new Failure('请选择要删除的书源');
          const r = await engineJson('/api/sources/delete', {
            ids
          });
          reply(res, 200, {
            deleted: r.deleted || 0
          });
          return;
        }
        if (p === '/read/api/admin/sources/test' && req.method === 'POST') {
          const d = await body(req);
          const id = Number(d.id);
          if (!Number.isFinite(id)) throw new Failure('书源编号无效');
          const r = await engineJson('/api/sources/test', {
            id
          });
          reply(res, 200, {
            ok: !!r.ok,
            count: r.count || 0,
            elapsed: r.elapsed || 0,
            error: r.error || ''
          });
          return;
        }
        throw new Failure('功能不存在', 404);
      }
      if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== `${secure ? 'https' : 'http'}://${req.headers.host}`) throw new Failure('请求来源不正确', 403);
      if (p === '/read/api/login' && req.method === 'POST') {
        throttle('login:' + req.socket.remoteAddress, 'search');
        const d = await body(req),
          u = await central('/api/sso/service-login', null, {
            username: d.username,
            password: d.password,
            companionService: 'kan'
          });
        res.setHeader('Set-Cookie', [cookie(u.session), cookie(u.companionSession).replace(cookieName, secure ? '__Host-pig_session' : 'pig_session')]);
        reply(res, 200, {
          ok: true
        });
        return;
      }
      if (p === '/read/api/logout' && req.method === 'POST') {
        const cookies = parseCookie(req);
        for (const token of [cookies[cookieName], cookies[secure ? '__Host-pig_session' : 'pig_session']].filter(Boolean)) await central('/api/sso/service-logout', token, {});
        res.setHeader('Set-Cookie', [cookie('', 0), cookie('', 0).replace(cookieName, secure ? '__Host-pig_session' : 'pig_session')]);
        reply(res, 200, {
          ok: true
        });
        return;
      }
      const u = await user(req, p !== '/read/api/session');
      throttle(u.subject, 'all');
      if (p === '/read/api/session' && req.method === 'GET') {
        reply(res, 200, {
          subject: u.subject,
          displayName: u.displayName,
          rights: u.rights,
          active: u.active,
          serverTime: Date.now()
        });
        return;
      }
      if (p === '/read/api/progress' && req.method === 'GET') {
        reply(res, 200, { items: await library.recent(u.subject) });
        return;
      }
      if (p === '/read/api/progress' && req.method === 'POST') {
        reply(res, 200, await library.saveProgress(u.subject, await body(req)));
        return;
      }
      if (p === '/read/api/ranks' && req.method === 'GET') {
        const cached = await library.cache('ranks');
        if (cached) {
          if (cached.updated + 3600000 < Date.now()) void refreshRanks().catch(() => {});
          reply(res, 200, {
            ...cached.data,
            updated: cached.updated
          });
        } else reply(res, 200, await refreshRanks());
        return;
      }
      if (p === '/read/api/search' && req.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim();
        if (!q || q.length > 80) throw new Failure('请输入 1–80 字的书名或作者');
        throttle(u.subject, 'search');
        let cached = queries.get(q);
        if (!cached || cached.until < Date.now()) {
          const result = await deduplicated('search:' + q, async () => await upstream('/api/search?' + new URLSearchParams({
            q,
            limit: '40',
            dedupe: '1',
            timeout: '8000'
          })));
          cached = {
            until: Date.now() + 300000,
            items: result.items.map(b => ({
              ticket: library.ticket(b),
              name: b.name,
              author: b.author,
              intro: (b.intro || '').slice(0, 180),
              cover: b.coverUrl || ''
            }))
          };
          queries.set(q, cached);
          if (queries.size > 100) queries.delete(queries.keys().next().value);
        }
        reply(res, 200, {
          items: cached.items
        });
        return;
      }
      if (p === '/read/api/resolve' && req.method === 'POST') {
        const d = library.accept((await body(req)).ticket);
        const b = await deduplicated('resolve:' + d.sourceId + d.bookUrl, async () => await upstream('/api/books/resolve', d));
        reply(res, 200, await library.save(d, b));
        return;
      }
      if (p === '/read/api/shelf' && req.method === 'GET') {
        reply(res, 200, {
          items: await library.list(u.subject)
        });
        return;
      }
      const shelfMatch = p.match(/^\/read\/api\/shelf\/([a-f0-9]{32})$/);
      if (shelfMatch) {
        if (req.method === 'POST') {
          reply(res, 200, await library.add(u.subject, shelfMatch[1]));
          return;
        }
        if (req.method === 'DELETE') {
          reply(res, 200, await library.remove(u.subject, shelfMatch[1]));
          return;
        }
      }
      const m = p.match(/^\/read\/api\/books\/([a-f0-9]{32})(?:\/(chapters|content))?$/);
      if (m && req.method === 'GET') {
        if (!m[2]) {
          const {
            descriptor,
            ...entry
          } = await library.get(m[1]);
          reply(res, 200, entry);
          return;
        }
        const index = Number(url.searchParams.get('index') || 0);
        if (!Number.isInteger(index) || index < 0 || index > 30000) throw new Failure('章节不存在');
        const result = await deduplicated(m[1] + m[2] + index, async () => {
          const {
            actual
          } = await book(m[1]);
          if (m[2] === 'content') return await upstream('/api/books/' + actual.id + '/content?index=' + index);
          const previous = await library.tocAt(m[1]),
            refresh = Date.now() - previous > (url.searchParams.get('refresh') === '1' ? 60000 : 7200000);
          let info = actual;
          if (refresh) info = await upstream('/api/books/' + actual.id + '?refresh=1').catch(() => actual);
          let chapters;
          try {
            chapters = await upstream('/api/books/' + actual.id + '/chapters' + (refresh ? '?refresh=1' : ''));
          } catch (error) {
            if (!previous) throw error;
            chapters = await upstream('/api/books/' + actual.id + '/chapters');
            return {
              ...chapters,
              updated: previous,
              stale: true
            };
          }
          const status = /连载/.test(info.kind || '') ? '连载中' : /完结/.test(info.kind || '') ? '已完结' : '';
          if (refresh || !previous) await library.noteToc(m[1], chapters.items, status);
          return {
            ...chapters,
            status,
            updated: await library.tocAt(m[1])
          };
        });
        if (m[2] === 'chapters') reply(res, 200, {
          items: result.items.map(c => ({
            index: c.index,
            title: c.title,
            isVolume: c.isVolume
          })),
          total: result.total,
          status: result.status || '',
          updated: result.updated,
          stale: result.stale || false
        });else reply(res, 200, {
          index: result.index,
          title: result.title,
          content: result.content,
          nextIndex: result.nextIndex,
          prevIndex: result.prevIndex
        });
        return;
      }
      throw new Failure('功能不存在', 404);
    }
    const fontFile = p.match(/^\/read\/fonts\/([a-z0-9-]+\.woff2|OFL-[A-Za-z]+\.txt)$/);
    if (fontFile && ['GET', 'HEAD'].includes(req.method)) {
      const path = new URL('fonts/' + fontFile[1], publicDir);
      if (!existsSync(path)) throw new Failure('字体不存在', 404);
      res.writeHead(200, {
        'Content-Type': p.endsWith('.woff2') ? 'font/woff2' : 'text/plain; charset=utf-8',
        'Cache-Control': 'public,max-age=31536000,immutable'
      });
      createReadStream(path).pipe(res);
      return;
    }
    const files = {
      '/read/account-menu.mjs': ['account-menu.mjs', 'text/javascript'],
      '/read/install.js': ['install.js', 'text/javascript'],
      '/read/install.css': ['install.css', 'text/css'],
      '/read/sw.js': ['sw.js', 'text/javascript'],
      '/read/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
      '/read/pig-icon-192.png': ['pig-icon-192.png', 'image/png'],
      '/read/pig-icon-512.png': ['pig-icon-512.png', 'image/png'],
      '/read/fonts.css': ['fonts.css', 'text/css'],
      '/read/': ['index.html', 'text/html'],
      '/read/app.js': ['app.js', 'text/javascript'],
      '/read/style.css': ['style.css', 'text/css'],
      '/read/pig-shell.css': ['pig-shell.css', 'text/css']
    };
    const file = files[p];
    if (!file || !['GET', 'HEAD'].includes(req.method)) throw new Failure('页面不存在', 404);
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: http: data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
    res.writeHead(200, {
      'Content-Type': file[1] + '; charset=utf-8',
      'Cache-Control': 'no-cache'
    });
    res.end(await readFile(new URL(file[0], publicDir)));
  } catch (e) {
    reply(res, e.status || 500, {
      error: e.status ? e.message : '加载遇到问题，请稍后重试'
    });
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 15000;
setInterval(async () => {
  try {
    await library.clean();
    for (const [q, v] of queries) if (v.until < Date.now()) queries.delete(q);
  } catch {
    console.error('reader cleanup failed');
  }
}, 1800000).unref();
server.listen(Number(process.env.READ_PORT || 18791), process.env.READ_HOST || '0.0.0.0', () => console.log('Reader gateway ready'));
