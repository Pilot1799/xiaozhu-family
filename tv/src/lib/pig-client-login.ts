import { NextRequest, NextResponse } from 'next/server';

import { portal, secure, sessionName, siteOrigin, videoCookie } from '@/lib/pig-sso';

// OrionTV uses the MoonTV JSON login endpoint and the native cookie jar.
// Issue both existing cookies; middleware still checks the current Happy rights.
export async function pigClientLogin(req: NextRequest) {
  const headers = { 'Cache-Control': 'no-store' };
  const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers });
  const origin = req.headers.get('origin');
  if ((origin && origin !== siteOrigin(req)) || req.headers.get('sec-fetch-site') === 'cross-site') {
    return fail('请从小猪TV或客户端登录', 403);
  }
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return fail('请求格式无效', 415);
  let data;
  try {
    const raw = await req.text();
    if (raw.length > 8192) return fail('登录信息过长', 413);
    data = JSON.parse(raw);
  } catch { return fail('请求格式无效', 400); }
  if (!data || typeof data.username !== 'string' || !data.username.trim() || data.username.length > 128 ||
      typeof data.password !== 'string' || !data.password || data.password.length > 128) return fail('请输入小猪用户名和密码', 400);
  try {
    const response = await fetch((process.env.HAPPY_INTERNAL_URL || 'http://127.0.0.1:18787') + '/api/sso/service-login', {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Bearer ' + process.env.KAN_ACCESS_TOKEN, 'X-Pig-Service': 'kan',
        'X-Pig-Client-IP': req.headers.get('x-real-ip') || 'unknown', Origin: portal, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: data.username.trim(), password: data.password })
    });
    const state = await response.json();
    if (!response.ok) return fail(state.error || '登录未成功，请稍后重试', response.status);
    const auth = await videoCookie(state.subject);
    const result = NextResponse.json({ ok: true }, { headers });
    result.cookies.set(sessionName, state.session, { path: '/', httpOnly: true, secure, sameSite: 'lax', maxAge: 14 * 86400 });
    result.cookies.set('auth', auth, { path: '/', httpOnly: false, secure, sameSite: 'lax', maxAge: 14 * 86400 });
    return result;
  } catch { return fail('账号服务暂时没有响应，请稍后重试', 503); }
}
