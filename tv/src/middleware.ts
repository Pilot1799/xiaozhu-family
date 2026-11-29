/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { isAccessTokenInvalidated } from '@/lib/access-token-invalidation';
import { getAuthInfoFromCookie } from '@/lib/auth';
import { TOKEN_CONFIG } from '@/lib/refresh-token';
import { isTVModeEnabled, resolveLoginPath } from '@/lib/tv-mode';

// Only a validated root request may seed the film catalog in the shared layout.
function forward(request: NextRequest, home = false) {
  const header = 'x-pig-home-entry';
  if (!home && !request.headers.has(header)) return NextResponse.next();
  const headers = new Headers(request.headers);
  if (home) headers.set(header, '1');
  else headers.delete(header);
  return NextResponse.next({request: {headers}});
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Live television was retired. Deny both old pages and every nested live API,
  // including saved bookmarks and requests from older installed PWA versions.
  if (process.env.PIG_SSO_ENABLED === '1' &&
      /^(?:\/(?:live|web-live|tv\/live)(?:\/|$)|\/api\/(?:live|web-live|admin\/live|admin\/web-live)(?:\/|$))/.test(pathname)) {
    return new NextResponse('Not Found', { status: 404 });
  }

  // The gateway hides this route. The internal handler also checks the service token.
  if (pathname === '/api/internal/sources') return NextResponse.next();
  if (process.env.NO_MEDIA_RELAY === '1' && pathname.startsWith('/api/')) {
    // Metadata/account APIs only. New upstream endpoints default to denied.
    const allowed = /^\/api\/(?:login|logout|register|change-password|server-config|search(?:\/(?:resources|one))?|detail|source-detail|home-cache|home-cover|catalog|short-drama|douban(?:\/detail)?|image-proxy|pig\/status|favorites|playrecords|searchhistory|skipconfigs|ad-filter|local-settings-sync|version|runtime-config|auth\/(?:refresh|devices)|admin\/(?:config|config_file|site|source|category|users|user|user-devices|ad-filter))(?:\/)?$/;
    if (!allowed.test(pathname)) return NextResponse.json({ error: '此部署仅支持客户端直连' }, { status: 404 });
  }
  if(process.env.PIG_SSO_ENABLED==='1'&&pathname==='/login'&&!request.nextUrl.searchParams.has('local'))return new NextResponse(null,{status:302,headers:{Location:'/start','Cache-Control':'no-store'}});
  const management = pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/api/admin/');
  if (management && !getAuthInfoFromCookie(request)) return new NextResponse('Not Found', { status: 404 });

  if (!isTVModeEnabled() && isTVModePath(pathname)) {
    return new NextResponse('Not Found', { status: 404 });
  }

  // 跳过不需要认证的路径
  if (shouldSkipAuth(pathname)) {
    return forward(request);
  }

  const storageType = process.env.NEXT_PUBLIC_STORAGE_TYPE || 'localstorage';

  if (!process.env.PASSWORD) {
    // 如果未配置密码，重定向到警告页面
    const warningUrl = new URL('/warning', request.url);
    return warningUrl.pathname === pathname ? NextResponse.next() : NextResponse.redirect(warningUrl);
  }

  // 从cookie获取认证信息
  const authInfo = getAuthInfoFromCookie(request);

  if (!authInfo) {
    return handleAuthFailure(request, pathname);
  }

  // localstorage模式：在middleware中完成验证
  if (storageType === 'localstorage') {
    if (!authInfo.password || authInfo.password !== process.env.PASSWORD) {
      return handleAuthFailure(request, pathname);
    }
    return forward(request, pathname === '/');
  }

  // 其他模式：验证签名和时间戳，支持自动续期
  // 检查是否有用户名（非localStorage模式下密码不存储在cookie中）
  if (!authInfo.username || !authInfo.role || !authInfo.signature || !authInfo.timestamp) {
    return handleAuthFailure(request, pathname);
  }

  // 强制要求新版 Cookie（必须包含 tokenId 和 refreshToken）
  if (!authInfo.tokenId || !authInfo.refreshToken || !authInfo.refreshExpires) {
    console.log(`Old cookie format detected for ${authInfo.username}, forcing re-login`);
    return handleAuthFailure(request, pathname);
  }

  // 验证 Token 时间戳
  const ACCESS_TOKEN_AGE = TOKEN_CONFIG.ACCESS_TOKEN_AGE;
  const now = Date.now();
  const age = now - authInfo.timestamp;

  // 先检查 Refresh Token 是否过期
  if (now >= authInfo.refreshExpires) {
    console.log(`Refresh token expired for ${authInfo.username}, redirecting to login`);
    return handleAuthFailure(request, pathname);
  }

  // Access Token 已过期
  if (age > ACCESS_TOKEN_AGE) {
    console.log(`Access token expired for ${authInfo.username}`);
    // 对于 API 请求，返回 401，让前端拦截器刷新并重试
    if (pathname.startsWith('/api')) {
      return new NextResponse('Access token expired', { status: 401 });
    }
    // 对于页面请求，允许通过，让前端 TokenRefreshManager 在页面加载后刷新
    // 不能返回 401 或重定向，否则页面无法加载，前端代码无法运行
    console.log(`Allowing page request to pass, frontend will refresh token`);
  }

  // Access Token 未过期，验证签名
  const isValidSignature = await verifySignature(
    authInfo.username,
    authInfo.role,
    authInfo.timestamp,
    authInfo.signature,
    process.env.PASSWORD || ''
  );

  if (!isValidSignature) {
    return handleAuthFailure(request, pathname);
  }

  if (isAccessTokenInvalidated(authInfo)) {
    console.log(`Access token invalidated for ${authInfo.username}`);
    return handleAuthFailure(request, pathname);
  }

  if (management && authInfo.role !== 'admin' && authInfo.role !== 'owner') {
    return new NextResponse('Not Found', { status: 404 });
  }
  if(process.env.PIG_SSO_ENABLED==='1'&&authInfo.role==='user'){
    const name=process.env.PIG_COOKIE_SECURE==='0'?'pig_session':'__Host-pig_session';const token=request.cookies.get(name)?.value;
    const denied=()=>pathname.startsWith('/api/')?NextResponse.json({error:'看剧权限未开通或已到期，请重新验证账号'},{status:403}):new NextResponse(null,{status:302,headers:{Location:'/start','Cache-Control':'no-store'}});
    if(!token)return denied();
    try{const r=await fetch((process.env.HAPPY_INTERNAL_URL||'http://127.0.0.1:18787')+'/api/sso/session',{headers:{Authorization:'Bearer '+process.env.KAN_ACCESS_TOKEN,'X-Pig-Service':'kan','X-Pig-Session':token},cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)return denied();const state=await r.json();if(!state.active)return denied();const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(state.subject));const expected='pig_'+Array.from(new Uint8Array(bytes)).map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,28);if(authInfo.username!==expected)return denied();}catch{return new NextResponse('账号验证暂不可用，请稍后重试',{status:503});}
  }
  // 签名验证通过
  // 注意：Token 续期由前端负责，Middleware 不再自动刷新
  return forward(request, pathname === '/');
}

// 验证签名
async function verifySignature(
  username: string,
  role: string,
  timestamp: number,
  signature: string,
  secret: string
): Promise<boolean> {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);

  // 构造与生成签名时相同的数据结构
  const dataToSign = JSON.stringify({
    username,
    role,
    timestamp
  });
  const messageData = encoder.encode(dataToSign);

  try {
    // 导入密钥
    const key = await crypto.subtle.importKey(
      'raw',
      keyData,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    // 将十六进制字符串转换为Uint8Array
    const signatureBuffer = new Uint8Array(
      signature.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || []
    );

    // 验证签名
    return await crypto.subtle.verify(
      'HMAC',
      key,
      signatureBuffer,
      messageData
    );
  } catch (error) {
    console.error('签名验证失败:', error);
    return false;
  }
}

// 处理认证失败的情况
function handleAuthFailure(
  request: NextRequest,
  pathname: string
): NextResponse {
  // 如果是 API 路由，返回 401 状态码
  if (pathname.startsWith('/api')) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  // TV 端页面未授权时进入电视扫码登录页
  if (process.env.PIG_SSO_ENABLED === '1') return new NextResponse(null, {status: 302, headers: {Location: '/start', 'Cache-Control': 'no-store'}});
  const loginUrl = new URL(resolveLoginPath(pathname), request.url);
  // 保留完整的URL，包括查询参数
  const fullUrl = `${pathname}${request.nextUrl.search}`;
  loginUrl.searchParams.set('redirect', fullUrl);
  return NextResponse.redirect(loginUrl);
}

// 判断是否需要跳过认证的路径
function shouldSkipAuth(pathname: string): boolean {
  if (pathname.startsWith('/pig-music/')) return true;
  if (['/sso/account','/sso/start','/sso/login','/sso/callback','/sso/logout','/login', '/register', '/warning', '/api/login', '/api/logout', '/api/register', '/api/auth/refresh', '/api/server-config'].includes(pathname)) return true;
  const skipPaths = [
    '/_next',
    '/favicon.ico',
    '/robots.txt',
    '/manifest.json',
    '/sw.js',
    '/workbox-',
    '/push-sw.js',
    '/icons/',
    '/logo.png',
    '/screenshot.png',
  ];

  return skipPaths.some((path) => pathname.startsWith(path));
}

function isTVModePath(pathname: string): boolean {
  return pathname === '/tv' || pathname.startsWith('/tv/') || pathname.startsWith('/api/tv-remote/');
}

// 配置middleware匹配规则
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
