'use client';

import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import { Download, Share, X } from 'lucide-react';
import { createContext, ReactNode, useContext, useEffect, useRef, useState } from 'react';

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};
const InstallContext = createContext({ installed: true, open: () => {} });

export function InstallAppProvider({ children }: { children: ReactNode }) {
  const pending = useRef<InstallPrompt | null>(null);
  // Until the browser reports its launch mode, keep the install action out of the header.
  const [installed, setInstalled] = useState(true);
  const [opened, setOpened] = useState(false);
  const [apple, setApple] = useState(false);
  const [canPrompt, setCanPrompt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const mode = window.matchMedia('(display-mode: standalone)');
    let completed = false;
    const update = () => setInstalled(completed || mode.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone);
    update();
    setApple(/iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
    const prompt = (event: Event) => { event.preventDefault(); pending.current = event as InstallPrompt; setCanPrompt(true); };
    const done = () => { completed = true; pending.current = null; setCanPrompt(false); setInstalled(true); setOpened(false); };
    window.addEventListener('beforeinstallprompt', prompt);
    window.addEventListener('appinstalled', done);
    window.addEventListener('pageshow', update);
    mode.addEventListener('change', update);
    return () => { window.removeEventListener('beforeinstallprompt', prompt); window.removeEventListener('appinstalled', done); window.removeEventListener('pageshow', update); mode.removeEventListener('change', update); };
  }, []);
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_PIG_SSO_ENABLED !== '1'
      || !('serviceWorker' in navigator) || !window.isSecureContext) return;
    // App Router does not execute next-pwa's Pages Router registration script.
    // First-time installation must not wait for every poster and optional page resource.
    void navigator.serviceWorker.register('/sw.js', {scope:'/', updateViaCache:'none'}).catch(() => {});
  }, []);
  const install = async () => {
    const prompt = pending.current;
    if (!prompt || busy) return;
    pending.current = null; setCanPrompt(false); setBusy(true);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') setOpened(false);
      else setMessage('已取消安装，仍可在浏览器里继续观看。');
    } catch { setMessage('可以通过浏览器菜单添加到主屏幕。'); }
    finally { setBusy(false); }
  };
  return <InstallContext.Provider value={{ installed, open: () => { setMessage(''); setOpened(true); } }}>
    {children}
    <Dialog open={opened} onClose={() => setOpened(false)} className='relative z-[10000]'>
      <div className='fixed inset-0 bg-black/40 backdrop-blur-sm' aria-hidden='true' />
      <div className='fixed inset-0 flex items-center justify-center p-5'>
        <DialogPanel className='w-full max-w-sm rounded-3xl bg-[var(--ui-surface)] p-6 text-[var(--ui-text)] shadow-2xl dark:bg-gray-900 dark:text-gray-100'>
          <div className='flex items-start justify-between'>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src='/icons/pig-192.png' width='64' height='64' alt='' className='rounded-2xl' />
            <button onClick={() => setOpened(false)} aria-label='关闭安装说明' className='rounded-full p-2 hover:bg-black/5'><X size={20} /></button>
          </div>
          <DialogTitle className='mt-5 text-xl font-bold'>把小猪放到桌面</DialogTitle>
          <p className='mt-2 text-sm leading-6 opacity-70'>音乐、影视共用一个图标，沿用现在的账号。</p>
          {apple ? <ol className='mt-5 space-y-3 text-sm leading-6'>
            <li>1. 在 Safari 中打开本站地址。</li>
            <li>2. 点浏览器的 <Share className='inline h-4 w-4' aria-hidden='true' /> <strong>分享</strong>，选择<strong>添加到主屏幕</strong>。</li>
            <li>3. 如果出现<strong>作为网页 App 打开</strong>，保持开启，再点<strong>添加</strong>。</li>
          </ol> : canPrompt ? <button disabled={busy} onClick={install} className='mt-6 w-full rounded-2xl bg-[var(--ui-action)] py-3 font-semibold text-white disabled:opacity-50'>安装小猪</button> : <p className='mt-5 text-sm leading-7'>打开浏览器菜单，选择<strong>安装应用</strong>或<strong>添加到主屏幕</strong>。iPhone / iPad 可在 Safari 的<strong>分享</strong>菜单中添加。</p>}
          {message && <p role='status' className='mt-4 text-sm leading-6'>{message}</p>}
        </DialogPanel>
      </div>
    </Dialog>
  </InstallContext.Provider>;
}

export function InstallAppButton() {
  const { installed, open } = useContext(InstallContext);
  if (installed) return null;
  return <button onClick={open} aria-label='安装 App' title='添加到主屏幕' className='flex h-10 items-center gap-1 rounded-full px-2 text-sm font-semibold text-[var(--ui-muted)] hover:bg-black/5 dark:text-green-300'><span aria-hidden='true'>↓</span><span>App</span></button>;
}
