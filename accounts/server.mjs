import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, statSync, realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { playbackQuality } from './playback-quality.mjs';
import { createStore, Invalid } from './store.mjs';
import { createAccounts, digest, equal, usernameValue } from './accounts.mjs';
import { createSso } from './sso.mjs';
import { createMemberAccounts } from './member-accounts.mjs';
import { createAdmin } from './admin.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const serviceProjects = ['ting', 'kan'];
const serviceLabels = {
  ting: '听歌',
  kan: '看剧',
  yue: '阅读'
};

const allowedAssets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/start': ['index.html', 'text/html; charset=utf-8'],
  '/admin': ['admin.html', 'text/html; charset=utf-8'],
  '/assets/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/assets/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/assets/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/assets/admin.css': ['admin.css', 'text/css; charset=utf-8'],
  '/assets/portal.css': ['portal.css', 'text/css; charset=utf-8'],
  '/assets/pig-icon.png': ['pig-icon.png', 'image/png']
};

const guardedText = (value, max, message) => {
  const string = typeof value === 'string' ? value.trim() : '';
  if (!string || string.length > max) throw new Invalid(message);
  return string;
};
const safeSecret = value => typeof value === 'string' && value.length >= 32;
const intId = value => {
  if (!Number.isSafeInteger(value) || value < 1) throw new Invalid('编号无效');
  return value;
};
async function requestBody(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > 16_384) throw new Invalid('请求过大', 413);
    parts.push(part);
  }
  return Buffer.concat(parts);
}
function decode(buffer, parse = JSON.parse) {
  try {
    const value = parse(buffer.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new Invalid('请求格式无效');
  }
}

export async function createApp(options = {}) {
  const env = options.env ?? process.env;
  const mode = env.HAPPY_MODE ?? 'demo';
  if (!['demo', 'live'].includes(mode)) throw new Error('HAPPY_MODE 只能是 demo 或 live');
  const demo = mode === 'demo';
  // 家庭版没有发信依赖，secret 仅用于 SSO 加密封装与流签名；缺失时现场生成并显式提示。
  const secret = env.HAPPY_SECRET || randomBytes(32).toString('hex');
  if (!demo && !safeSecret(env.HAPPY_SECRET)) console.warn('HAPPY_SECRET 未配置，本次启动生成临时密钥；重启后已有会话将失效。');
  const database = options.database ?? env.HAPPY_DATABASE ?? resolve(root, 'data', demo ? 'demo.sqlite' : 'live.sqlite');
  if (database !== ':memory:') mkdirSync(dirname(database), {
    recursive: true,
    mode: 0o700
  });
  const store = await createStore(database, demo, options.clock ?? Date.now);
  const accounts = createAccounts(store, {
    demo,
    secret
  });
  const sso = await createSso(store, accounts, env, options.ssoFetch);
  const members = await createMemberAccounts(store, accounts, sso, env, options.memberFetch ?? options.ssoFetch);
  const admin = await createAdmin(store, accounts, members);

  const cookieName = 'happy_session';
  const limits = new Map();
  let lastCleanup = store.clock();
  function limit(key, max = 12, span = 60_000) {
    const now = store.clock();
    if (now - lastCleanup >= 60_000) {
      for (const [name, claim] of limits) {
        if (claim.until <= now) limits.delete(name);
      }
      lastCleanup = now;
    }
    let current = limits.get(key);
    if (!current || current.until <= now) {
      if (limits.size >= 25_000) throw new Invalid('请求过多，请稍后重试', 429);
      current = {
        used: 0,
        until: now + span
      };
      limits.set(key, current);
    }
    if (++current.used > max) throw new Invalid('请求过多，请稍后重试', 429);
  }
  const client = req => env.HAPPY_TRUST_REVERSE_PROXY === '1' && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'].split(',').at(-1).trim() : req.socket.remoteAddress;
  const ipKey = (req, family) => family + ':' + client(req);
  function sessionCookie(response, token) {
    response.setHeader('Set-Cookie', cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (token ? accounts.expiry / 1000 : 0) + (env.PIG_COOKIE_SECURE === '1' ? '; Secure' : ''));
  }
  async function openPortalSession(res, token) {
    sessionCookie(res, token);
    if (!sso.enabled) return;
    const user = await accounts.session(token);
    const child = await accounts.issueSession(user.id, digest(token), 'kan');
    const secureCookie = env.PIG_COOKIE_SECURE === '1';
    const name = secureCookie ? '__Host-pig_session' : 'pig_session';
    res.setHeader('Set-Cookie', [res.getHeader('Set-Cookie'),
      name + '=' + child + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + accounts.expiry / 1000 + (secureCookie ? '; Secure' : '')]);
  }
  function account(req, admin = false) {
    if (!req.user) throw new Invalid('请先登录', 401);
    if (admin && !req.user.is_admin) throw new Invalid('此页面需要管理员账号', 403);
    return req.user.id;
  }
  async function checkRights(user, service) {
    if (!['ting', 'kan'].includes(service)) throw new Invalid('服务不存在', 404);
    if (!(await store.rights(user))[service].active) throw new Invalid('账号已停用，请联系管理员', 403);
  }
  const routes = new Map();
  function route(method, path, fn, {
    guard = 'public'
  } = {}) {
    routes.set(method + ' ' + path, {
      fn,
      guard
    });
  }
  const post = (path, fn, guard = 'public') => route('POST', path, fn, {
    guard
  });
  const get = (path, fn, guard = 'public') => route('GET', path, fn, {
    guard
  });
  const needsSetup = async () => (await store.userCount()) === 0;
  const frontState = async req => ({
    demo,
    needsSetup: await needsSetup(),
    registrationEnabled: false,
    memberAccounts: true,
    mailReady: false,
    singleSignOn: sso.enabled,
    accountOrigin: null,
    ready: {
      ting: demo || env.TING_READY === '1' || true,
      kan: demo || env.KAN_READY === '1' || true
    },
    services: serviceLabels,
    user: req.user ? {
      username: req.user.username,
      admin: Boolean(req.user.is_admin),
      disabled: Boolean(req.user.disabled)
    } : null,
    rights: req.user ? await store.rights(req.user.id) : null,
    serverTime: store.clock()
  });
  await get('/health', async () => {
    await store.get('SELECT 1');
    return {
      ok: true,
      mode: demo ? 'demo' : 'live'
    };
  });
  post('/api/setup', async ({
    data,
    res
  }) => {
    if (!(await needsSetup())) throw new Invalid('已初始化，请登录', 409);
    if (data.isAdmin !== true) throw new Invalid('首个账号必须是管理员', 400);
    const result = await members.create({
      username: data.username,
      password: data.password,
      isAdmin: true
    });
    await openPortalSession(res, await accounts.login(result.username, data.password));
    return {
      username: result.username
    };
  });
  await get('/api/state', async ({
    req
  }) => await frontState(req));
  post('/api/auth/login', async ({
    req,
    data,
    res
  }) => {
    limit(ipKey(req, 'auth'), 20);
    limit('login:' + digest(String(data.username || '').trim().toLowerCase()), 12, 15 * 60_000);
    const token = await accounts.login(data.username, data.password);
    const user = await accounts.session(token);
    await members.ensureMusic(user.id, user.username, data.password);
    await openPortalSession(res, token);
    return {};
  });
  post('/api/auth/signout', async ({
    req,
    res
  }) => {
    await accounts.logout(req.sessionToken);
    sessionCookie(res, '');
    return {};
  });
  await get('/sso/authorize', async ({
    req,
    res,
    url
  }) => {
    const params = {
      service: url.searchParams.get('service'),
      state: url.searchParams.get('state'),
      challenge: url.searchParams.get('challenge')
    };
    if (!sso.enabled || !serviceProjects.includes(params.service) || !/^[a-f0-9]{64}$/.test(params.state || '') || !/^[a-f0-9]{64}$/.test(params.challenge || '')) throw new Invalid('登录跳转请求无效', 400);
    if (!req.user) {
      res.writeHead(302, {
        Location: '/start?flow=' + Buffer.from(JSON.stringify(params)).toString('base64url')
      });
      res.end();
      return;
    }
    try {
      const code = await sso.issue(req.user, params, req.sessionToken);
      const target = new URL('/sso/callback', 'http://localhost');
      target.searchParams.set('code', code);
      target.searchParams.set('state', params.state);
      res.writeHead(302, {
        Location: target.pathname + target.search,
        'Referrer-Policy': 'no-referrer'
      });
      res.end();
    } catch (error) {
      if (error instanceof Invalid && error.status === 401) {
        await accounts.logout(req.sessionToken);
        sessionCookie(res, '');
        res.writeHead(302, {
          Location: '/start?flow=' + Buffer.from(JSON.stringify(params)).toString('base64url')
        });
        res.end();
        return;
      }
      if (!(error instanceof Invalid) || error.status !== 403) throw error;
      const content = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>小猪家庭版 · 账号</title><body style="margin:0;background:#f5f3ec;color:#315c46;font:16px system-ui"><main style="max-width:450px;margin:18vh auto;padding:35px"><h1>账号不可用</h1><p>' + error.message + '</p><p>音乐、影视和阅读共用一个账号。</p><a href="/start" style="display:inline-block;background:#315c46;color:white;padding:13px 24px;border-radius:10px;text-decoration:none">返回账号页</a></main></body></html>';
      res.writeHead(403, {
        'Content-Type': 'text/html; charset=utf-8'
      });
      res.end(content);
    }
  });
  post('/api/sso/exchange', async ({
    req,
    data
  }) => await sso.exchange(req, data));
  post('/api/sso/service-logout', async ({
    req
  }) => await sso.serviceLogout(req));
  post('/api/sso/service-login', async ({
    req,
    data
  }) => {
    sso.authorizeService(req);
    limit('app-login:' + digest(String(data.username || '').trim().toLowerCase()), 12, 15 * 60_000);
    limit('app-login-ip:' + digest(String(req.headers['x-pig-client-ip'] || 'private')), 30, 15 * 60_000);
    return await sso.serviceLogin(req, data);
  });
  await get('/api/sso/session', async ({
    req
  }) => await sso.session(req));
  await get('/api/sso/reader-session', async ({
    req
  }) => await sso.readerSession(req));
  await get('/api/sso/music-from-tv', async ({
    req
  }) => await sso.musicFromTv(req));
  post('/api/sso/music-client', async ({
    req,
    data
  }) => await sso.musicClientRights(req, data.username));
  await get('/sso/logout', async ({
    req,
    res
  }) => {
    await accounts.logout(req.sessionToken);
    sessionCookie(res, '');
    res.writeHead(302, {
      Location: '/start'
    });
    res.end();
  });
  // 播放统计（保留原实现）
  const quality = await playbackQuality(store);
  post('/api/playback/event', async ({
    req,
    user,
    data
  }) => {
    limit('playback:' + user, 240, 60000);
    return quality.event(user, data);
  }, 'user');
  post('/api/playback/proven', async ({
    user,
    data
  }) => {
    limit('recommend:' + user, 90, 60000);
    return quality.proven(data);
  }, 'user');
  let healthCache;
  let healthPending;
  const serviceHealth = async () => {
    if (healthCache && healthCache.at + 30000 > store.clock()) return healthCache;
    if (healthPending) return healthPending;
    healthPending = (async () => {
      const targets = [
        ['account', '统一账号', null],
        ['music', '音乐服务', env.MUSIC_HEALTH_URL || 'http://music:18790/health'],
        ['tv', '影视服务', env.TV_HEALTH_URL || 'http://tv:3000/api/server-config'],
        ['reader', '阅读服务', env.READER_HEALTH_URL || 'http://reader:18791/health'],
        ['reader-engine', '阅读引擎', env.READER_ENGINE_HEALTH_URL || 'http://reader-engine:8080/api/stats']
      ];
      const services = await Promise.all(targets.map(async ([id, name, url]) => {
        if (!url) return {
          id,
          name,
          ok: true,
          ms: 0
        };
        const start = Date.now();
        try {
          const response = await (options.healthFetch || fetch)(url, {
            redirect: 'manual',
            signal: AbortSignal.timeout(2000)
          });
          if (response.status !== 200) {
            await response.body?.cancel();
            return {id, name, ok: false, ms: Date.now() - start, detail: 'HTTP ' + response.status};
          }
          const body = await response.json();
          const ok = id === 'music'
            ? body?.ok === true && body.mode === 'music-preview'
            : id === 'reader-engine'
              ? typeof body === 'object' && body !== null
              : id === 'tv'
                ? typeof body?.Version === 'string' && !!body.Version
                : body?.ok === true;
          return {
            id,
            name,
            ok,
            detail: ok ? undefined : '服务响应格式异常',
            ms: Date.now() - start
          };
        } catch (e) {
          return {
            id,
            name,
            ok: false,
            detail: e.name === 'TimeoutError' ? '检查超时' : e instanceof SyntaxError ? '服务响应格式异常' : '连接失败',
            ms: Date.now() - start
          };
        }
      }));
      healthCache = {
        at: store.clock(),
        services
      };
      return healthCache;
    })().finally(() => {
      healthPending = null;
    });
    return healthPending;
  };
  await get('/api/admin/overview', async () => ({
    accounts: await members.summary(),
    health: await serviceHealth(),
    playback: await quality.summary()
  }), 'admin');
  await get('/api/admin/users', async () => await admin.list(), 'admin');
  post('/api/admin/users/create', async ({
    data,
    user
  }) => await admin.create(data, user), 'admin');
  post('/api/admin/users/disable', async ({
    data,
    user
  }) => await admin.setDisabled(data, user), 'admin');
  post('/api/admin/users/delete', async ({
    data,
    user
  }) => await admin.remove(data, user), 'admin');
  post('/api/admin/users/password', async ({
    data,
    user
  }) => await admin.resetPassword(data, user), 'admin');

  // 内容源管理：把音乐/影视/阅读三条线的源配置聚合到机主后台，各服务内部接口用服务令牌鉴权。
  const serviceBase = (healthUrl, suffix, fallback) => (healthUrl || fallback).replace(suffix, '');
  const callService = async (url, { token, data, headers, timeout = 30_000 } = {}) => {
    let response;
    try {
      response = await fetch(url, {
        method: data ? 'POST' : 'GET',
        headers: {
          ...headers,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json'
        },
        body: data ? JSON.stringify(data) : undefined,
        signal: AbortSignal.timeout(timeout)
      });
    } catch {
      throw new Invalid('服务暂时没有响应，请稍后重试', 503);
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Invalid(result.error || '服务处理失败，请稍后重试', response.status);
    return result;
  };
  const musicBase = () => serviceBase(env.MUSIC_HEALTH_URL, /\/health$/, 'http://music:18790');
  const readerBase = () => serviceBase(env.READER_HEALTH_URL, /\/health$/, 'http://reader:18791');
  const tvBase = () => serviceBase(env.TV_HEALTH_URL, /\/api\/server-config$/, 'http://tv:3000');
  const MUSIC_LABELS = {
    wy: '网易云音乐',
    tx: '腾讯音乐',
    kw: '酷我音乐',
    kg: '酷狗音乐',
    mg: '咪咕音乐'
  };
  await get('/api/admin/sources', async () => {
    const section = async fn => {
      try {
        return await fn();
      } catch (error) {
        return {
          error: error.message || '读取失败'
        };
      }
    };
    const [music, tv, reader] = await Promise.all([
      section(async () => {
        const enabled = (await callService(musicBase() + '/api/music/sources', {
          token: env.TING_ACCESS_TOKEN
        })).sources || [];
        return {
          items: Object.keys(MUSIC_LABELS).map(code => ({
            code,
            label: MUSIC_LABELS[code],
            enabled: enabled.includes(code)
          }))
        };
      }),
      section(async () => await callService(tvBase() + '/api/internal/sources', {
        token: env.KAN_ACCESS_TOKEN
      })),
      section(async () => await callService(readerBase() + '/read/api/admin/sources', {
        token: env.READ_ACCESS_TOKEN
      }))
    ]);
    return {
      music,
      tv,
      reader
    };
  }, 'admin');
  post('/api/admin/sources/music', async ({ data }) => await callService(musicBase() + '/api/music/sources', {
    token: env.TING_ACCESS_TOKEN,
    data: {
      sources: data.sources
    }
  }), 'admin');
  post('/api/admin/sources/music-test', async ({ user }) => await callService(musicBase() + '/api/music/source-test', {
    token: env.TING_ACCESS_TOKEN,
    headers: await sso.musicCheckHeaders(user),
    data: {},
    timeout: 90_000
  }), 'admin');
  post('/api/admin/sources/tv-toggle', async ({ data }) => await callService(tvBase() + '/api/internal/sources', {
    token: env.KAN_ACCESS_TOKEN,
    data: {
      key: data.key,
      enabled: data.enabled === true
    }
  }), 'admin');
  post('/api/admin/sources/reader-import', async ({ data }) => await callService(readerBase() + '/read/api/admin/sources/import', {
    token: env.READ_ACCESS_TOKEN,
    data: {
      text: data.text,
      url: data.url
    },
    timeout: 60_000
  }), 'admin');
  post('/api/admin/sources/reader-toggle', async ({ data }) => await callService(readerBase() + '/read/api/admin/sources/toggle', {
    token: env.READ_ACCESS_TOKEN,
    data: { id: data.id, enabled: data.enabled }
  }), 'admin');
  post('/api/admin/sources/reader-delete', async ({ data }) => await callService(readerBase() + '/read/api/admin/sources/delete', {
    token: env.READ_ACCESS_TOKEN,
    data: {
      ids: data.ids
    }
  }), 'admin');
  post('/api/admin/sources/reader-test', async ({ data }) => await callService(readerBase() + '/read/api/admin/sources/test', {
    token: env.READ_ACCESS_TOKEN,
    data: {
      id: data.id
    },
    timeout: 60_000
  }), 'admin');

  function securityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  }
  function sendJson(res, status, data) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8'
    });
    res.end(JSON.stringify(data));
  }
  const server = createServer({
    requestTimeout: 15_000,
    headersTimeout: 10_000
  }, async (req, res) => {
    securityHeaders(res);
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/favicon.ico' && ['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(204).end();
        return;
      }
      req.sessionToken = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
      req.user = await accounts.session(req.sessionToken);
      if (req.user?.service) req.user = null;
      const adminPath = url.pathname.startsWith('/api/admin/');
      const staffPage = url.pathname === '/admin' || url.pathname.startsWith('/admin/');
      if (adminPath && !req.user?.is_admin || staffPage && !req.user?.is_admin) {
        throw new Invalid('页面不存在', 404);
      }
      const matched = routes.get(req.method + ' ' + url.pathname);
      if (matched) {
        let user;
        let data;
        if (matched.guard !== 'public') user = account(req, matched.guard === 'admin');
        if (req.method === 'POST') {
          const scheme = env.PIG_COOKIE_SECURE === '1' ? 'https' : 'http';
          const origin = scheme + '://' + req.headers.host;
          const serviceCall = url.pathname.startsWith('/api/sso/') && req.headers.origin === 'http://' + req.headers.host && req.headers.authorization && sso.authorizeService(req);
          if (req.headers.origin && req.headers.origin !== origin && !serviceCall && !(demo && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress))) {
            throw new Invalid('请从当前网站提交操作', 403);
          }
          if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Invalid('请求格式无效', 415);
          data = decode(await requestBody(req));
        }
        const result = await matched.fn({
          req,
          res,
          data,
          url,
          user
        });
        if (!res.writableEnded) sendJson(res, 200, result);
        return;
      }
      const asset = Object.hasOwn(allowedAssets, url.pathname) && allowedAssets[url.pathname];
      if (asset && ['GET', 'HEAD'].includes(req.method)) {
        const payload = readFileSync(resolve(root, 'public', asset[0]));
        res.writeHead(200, {
          'Content-Type': asset[1],
          'Content-Length': payload.length
        });
        res.end(req.method === 'HEAD' ? undefined : payload);
        return;
      }
      throw new Invalid('页面不存在', 404);
    } catch (error) {
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return;
      }
      if (!(error instanceof Invalid)) (options.log ?? console).error('Request handling failed:', error?.code ?? error?.name);
      sendJson(res, error instanceof Invalid ? error.status : 500, {
        error: error instanceof Invalid ? error.message : '系统暂时无法处理，请稍后重试'
      });
    }
  });
  let cleanupAt = 0;
  let timer;
  if (options.timer !== false) {
    timer = setInterval(async () => {
      if (store.clock() - cleanupAt > 60_000) {
        try {
          await store.run('DELETE FROM sessions WHERE expires_at<=?', store.clock());
          await store.run('DELETE FROM sso_codes WHERE expires_at<=?', store.clock());
          await store.run('DELETE FROM audit WHERE at<? OR id <= (SELECT COALESCE(MAX(id),0)-10000 FROM audit)', store.clock() - 30 * 86400000);
          cleanupAt = store.clock();
        } catch {
          (options.log ?? console).error('Session cleanup failed');
        }
      }
    }, 60000);
    timer.unref();
  }
  return {
    server,
    store,
    stopTimer: () => clearInterval(timer)
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const app = await createApp();
  const port = Number(process.env.HAPPY_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('HAPPY_PORT 无效');
  app.server.listen(port, '0.0.0.0', () => console.log('小猪家庭版账号服务 http://0.0.0.0:' + port));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      app.stopTimer();
      app.server.close(async () => {
        await app.store.db.close();
        process.exit(0);
      });
    });
  }
}
