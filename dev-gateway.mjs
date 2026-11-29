// 小猪家庭版 · 开发冒烟网关（仅 dev-run.sh 用）
// 按 gateway/nginx.conf 的同一张路由表把请求分发到本机进程端口：
//   / /start /admin /assets/ /api/state /api/setup /api/auth/ /api/admin/ /api/sso/
//   /api/playback/ /sso/authorize /sso/logout /member-api/ /account/* -> accounts(8787)
//   /listen-api/ /rest/ -> music(18790)；/read/ -> reader(18791)；其余 -> tv(3000)
// 与 nginx 的差别：不支持 WebSocket（影视实时功能在进程冒烟里不验，容器验收时走真 nginx）。
import http from 'node:http';

const ACCOUNTS = 8787;
const MUSIC = 18790;
const READER = 18791;
const TV = 3000;
const port = Number(process.env.DEV_GATEWAY_PORT || 8680);

function targetFor(path) {
  if (path.startsWith('/api/internal/')) return { hidden: true };
  if (path === '/read') return { redirect: '/read/' };
  if (path === '/start' || path === '/admin' || path.startsWith('/assets/')) return { port: ACCOUNTS };
  if (path === '/api/state' || path === '/api/setup') return { port: ACCOUNTS };
  if (path.startsWith('/api/auth/') || path.startsWith('/api/admin/') || path.startsWith('/api/sso/') || path.startsWith('/api/playback/')) return { port: ACCOUNTS };
  if (path === '/sso/authorize' || path === '/sso/logout') return { port: ACCOUNTS };
  if (path.startsWith('/member-api/')) return { port: ACCOUNTS, rewrite: '/api/' + path.slice('/member-api/'.length) };
  if (path === '/account/authorize') return { port: ACCOUNTS, rewrite: '/sso/authorize' };
  if (path === '/account/logout') return { port: ACCOUNTS, rewrite: '/sso/logout' };
  if (path.startsWith('/listen-api/') || path.startsWith('/rest/')) return { port: MUSIC };
  if (path.startsWith('/read/')) return { port: READER };
  return { port: TV };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const route = targetFor(url.pathname);
  if (route.hidden) { res.writeHead(404).end(); return; }
  if (route.redirect) {
    res.writeHead(302, { Location: route.redirect });
    res.end();
    return;
  }
  const path = (route.rewrite || url.pathname) + url.search;
  const upstream = http.request({
    host: '127.0.0.1',
    port: route.port,
    path,
    method: req.method,
    headers: { ...req.headers, host: req.headers.host || 'localhost', 'x-real-ip': req.socket.remoteAddress || '', 'x-forwarded-for': req.socket.remoteAddress || '' },
    timeout: 120000
  }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy(new Error('upstream timeout')));
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '上游服务暂未响应' }));
  });
  req.pipe(upstream);
});
server.listen(port, '127.0.0.1', () => console.log('dev gateway on http://127.0.0.1:' + port));
