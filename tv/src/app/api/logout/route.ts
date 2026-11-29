import { NextRequest, NextResponse } from 'next/server';

import { invalidateDeviceAccessToken } from '@/lib/access-token-invalidation';
import { getAuthInfoFromCookie } from '@/lib/auth';
import { getStorage } from '@/lib/db';
import { revokeRefreshToken } from '@/lib/refresh-token';
import { portal, secure, sessionName, siteOrigin } from '@/lib/pig-sso';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (process.env.PIG_SSO_ENABLED === '1') {
    const origin = request.headers.get('origin');
    if ((origin && origin !== siteOrigin(request)) || request.headers.get('sec-fetch-site') === 'cross-site') {
      return NextResponse.json({error:'请从当前页面或客户端退出'},{status:403});
    }
    const session = request.cookies.get(sessionName)?.value;
    if (session) {
      try {
        const r = await fetch((process.env.HAPPY_INTERNAL_URL || 'http://127.0.0.1:18787') + '/api/sso/service-logout', {
          method:'POST',cache:'no-store',signal:AbortSignal.timeout(5000),headers:{
            Authorization:'Bearer '+process.env.KAN_ACCESS_TOKEN,'X-Pig-Service':'kan','X-Pig-Session':session,
            Origin:portal,'Content-Type':'application/json'
          },body:'{}'
        });
        if(!r.ok) return NextResponse.json({error:'退出暂未完成，请重试'},{status:503});
      } catch { return NextResponse.json({error:'退出暂未完成，请重试'},{status:503}); }
    }
  }
  const authInfo = getAuthInfoFromCookie(request);

  // 撤销当前设备的 Refresh Token
  if (authInfo && authInfo.username && authInfo.tokenId) {
    try {
      invalidateDeviceAccessToken(authInfo.username, authInfo.tokenId);
      await revokeRefreshToken(authInfo.username, authInfo.tokenId);
      const storage = getStorage();
      await storage.deletePushSubscriptionsByTokenId?.(authInfo.username, authInfo.tokenId);
    } catch (error) {
      console.error('Failed to revoke refresh token:', error);
    }
  }

  const response = NextResponse.json({ ok: true });
  if(process.env.PIG_SSO_ENABLED==='1') response.cookies.set(sessionName,'',{path:'/',maxAge:0,httpOnly:true,secure,sameSite:'lax'});

  // 清除认证cookie
  response.cookies.set('auth', '', {
    path: '/',
    expires: new Date(0),
    sameSite: 'lax',
    httpOnly: false,
    secure: false,
  });

  return response;
}
