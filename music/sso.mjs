import { randomBytes, createHash, createHmac, timingSafeEqual } from 'node:crypto';
const enabled = process.env.PIG_SSO_ENABLED === '1';
const portal = process.env.HAPPY_ORIGIN || '';
const internal = process.env.HAPPY_INTERNAL_URL || 'http://127.0.0.1:8787';
const key = process.env.TING_ACCESS_TOKEN || '';
const secure = process.env.PIG_COOKIE_SECURE !== '0';
const sessionName = secure ? '__Host-pig_session' : 'pig_session',
  flowName = secure ? '__Host-pig_flow' : 'pig_flow';
const parse = req => Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split(/=(.*)/s)).filter(a => a[0]).map(a => [a[0], a[1] || '']));
const cookie = (name, value, age) => name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age + (secure ? '; Secure' : '');
const hash = x => createHash('sha256').update(x).digest('hex');
const sign = x => createHmac('sha256', key).update('pig-flow:' + x).digest('hex');
const match = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const json = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8'
  });
  res.end(JSON.stringify(data));
};
const escape = x => String(x).replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[c]);
export async function central(path, {
  session,
  body
} = {}) {
  const r = await fetch(internal + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + key,
      'X-Pig-Service': 'ting',
      ...(portal ? {
        Origin: portal
      } : {}),
      ...(session ? {
        'X-Pig-Session': session
      } : {}),
      ...(body ? {
        'Content-Type': 'application/json'
      } : {})
    },
    ...(body ? {
      body: JSON.stringify(body)
    } : {}),
    signal: AbortSignal.timeout(10000)
  });
  const d = await r.json();
  if (!r.ok) throw Object.assign(new Error(d.error || '统一账号暂不可用'), {
    status: r.status
  });
  return d;
}
// 家庭版单域名部署：默认全部视为 TV 内嵌（/listen/、/listen-api/）。
// 独立音乐站域名（如另有反向代理）可用 PIG_MUSIC_STANDALONE_HOSTS 列出。
const standaloneHosts = new Set((process.env.PIG_MUSIC_STANDALONE_HOSTS || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean));
export const embeddedMusic = req => !standaloneHosts.has(String(req.headers.host || '').split(':')[0].toLowerCase());
const sessionPath = req => embeddedMusic(req) ? '/api/sso/music-from-tv' : '/api/sso/session';
export async function musicProfile(req) {
  const token = parse(req)[sessionName];
  if (!token) throw Object.assign(new Error('请先登录小猪账号'), {
    status: 401
  });
  return central(sessionPath(req), {session: token});
}
export function headersForMusicProfile(state) {
  if (!state.active || !state.musicAuth) throw Object.assign(new Error('账号已停用或未关联音乐账号，请联系管理员'), {
    status: 403
  });
  return {
    'x-user-name': state.musicAuth.username,
    'x-user-token': state.musicAuth.token
  };
}
export async function musicAuthHeaders(req) {
  return headersForMusicProfile(await musicProfile(req));
}
export { enabled as ssoEnabled };
export async function handleSso(req, res, url) {
  if (url.pathname === '/api/pig/config') {
    json(res, 200, {
      singleSignOn: enabled,
      embedded: embeddedMusic(req),
      portal: embeddedMusic(req) ? '/start' : portal,
      music: process.env.TING_URL || '/listen/',
      tv: process.env.KAN_URL || '/',
      owned: (process.env.PIG_OWNED_HOSTS || '').split(',').map(item => item.trim()).filter(Boolean)
    });
    return true;
  }
  if (!enabled) return false;
  try {
    if (url.pathname === '/api/pig/session') {
      const token = parse(req)[sessionName];
      if (!token) {
        json(res, 401, {
          error: '尚未登录'
        });
        return true;
      }
      const p = await central(sessionPath(req), {
        session: token
      });
      json(res, 200, {
        displayName: p.displayName,
        active: p.active,
        rights: p.rights,
        serverTime: Date.now()
      });
      return true;
    }
    if (url.pathname === '/sso/start') {
      const flow = {
        state: randomBytes(32).toString('hex'),
        verifier: randomBytes(32).toString('hex'),
        expires: Date.now() + 300000
      };
      const payload = Buffer.from(JSON.stringify(flow)).toString('base64url');
      res.setHeader('Set-Cookie', cookie(flowName, payload + '.' + sign(payload), 300));
      const target = new URL('/account/authorize', portal || 'http://' + req.headers.host);
      target.search = new URLSearchParams({
        service: 'ting',
        state: flow.state,
        challenge: hash(flow.verifier)
      }).toString();
      res.writeHead(302, {
        Location: target.href
      });
      res.end();
      return true;
    }
    if (url.pathname === '/sso/callback') {
      const [payload, sig] = String(parse(req)[flowName] || '').split('.');
      if (!payload || !sig || !match(sig, sign(payload))) throw new Error('登录跳转校验失败，请重新登录');
      const flow = JSON.parse(Buffer.from(payload, 'base64url'));
      if (flow.expires < Date.now() || flow.state !== url.searchParams.get('state')) throw new Error('登录链接已过期，请重试');
      const result = await central('/api/sso/exchange', {
        body: {
          code: url.searchParams.get('code'),
          state: flow.state,
          verifier: flow.verifier
        }
      });
      res.setHeader('Set-Cookie', [cookie(sessionName, result.session, 14 * 86400), cookie(flowName, '', 0)]);
      res.writeHead(302, {
        Location: '/music/'
      });
      res.end();
      return true;
    }
    if (url.pathname === '/sso/logout') {
      res.setHeader('Set-Cookie', cookie(sessionName, '', 0));
      res.writeHead(302, {
        Location: portal ? new URL('/account/logout', portal).href : '/account/logout'
      });
      res.end();
      return true;
    }
  } catch (e) {
    if (url.pathname.startsWith('/api/')) json(res, e.status || 401, {
      error: e.message
    });else {
      res.writeHead(e.status || 401, {
        'Content-Type': 'text/html; charset=utf-8'
      });
      res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main style="max-width:420px;margin:18vh auto;padding:30px;font:16px system-ui;color:#315c46"><h1>小猪音乐</h1><p>' + escape(e.message) + '</p><a href="/start">返回账号页</a></main>');
    }
    return true;
  }
  return false;
}
