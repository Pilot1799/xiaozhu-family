// No automatic media/book cache: storage remains bounded by existing user controls.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>小猪 · 暂时离线</title><body style="font:16px/1.8 system-ui;color-scheme:light dark;background:Canvas;color:CanvasText;margin:48px 24px"><h1>暂时没有网络</h1><p>连接网络后即可继续使用。</p><a href="./" style="color:inherit">重新连接</a></body></html>',
    {status:503, headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}
  )));
});
