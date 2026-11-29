'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export const serviceLinks = [['/listen', '音乐'], ['/', '影视'], ['/reading', '阅读']] as const;
const isService = (path: string) => serviceLinks.some(([href]) => path === href);

export function usePigServiceNavigation() {
  const route = usePathname();
  const [selected, setSelected] = useState<string | null>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const visiblePath = isService(route) ? selected ?? route : route;
  const lastVisible = useRef(visiblePath);
  useLayoutEffect(() => {
    if (lastVisible.current !== visiblePath && isService(visiblePath)) {
      window.scrollTo(0, scrollPositions.current.get(visiblePath) ?? 0);
    }
    lastVisible.current = visiblePath;
  }, [visiblePath]);
  const target = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const lastWrite = useRef(-Infinity);

  const commit = useCallback(() => {
    clearTimeout(timer.current);
    const href = target.current;
    target.current = null;
    if (href === location.pathname) setSelected(null);
    if (href && isService(location.pathname) && href !== location.pathname) {
      window.history.pushState(null, '', href);
      lastWrite.current = performance.now();
    }
  }, []);

  useEffect(() => {
    const followHistory = () => {
      clearTimeout(timer.current);
      target.current = null;
      setSelected(null);
    };
    const beforeContent = (event: Event) => {
      if (target.current && !(event.target instanceof Element && event.target.closest('.pig-service-switch'))) commit();
    };
    document.addEventListener('click', beforeContent, true);
    document.addEventListener('submit', beforeContent, true);
    window.addEventListener('popstate', followHistory);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener('click', beforeContent, true);
      document.removeEventListener('submit', beforeContent, true);
      window.removeEventListener('popstate', followHistory);
    };
  }, [commit]);

  useEffect(() => {
    if (!isService(route) || (!target.current && selected === route)) setSelected(null);
  }, [route, selected]);

  const switchService = (href: string) => {
    if (!isService(location.pathname) || !isService(href)) return false;
    if ((target.current ?? location.pathname) === href) return true;
    scrollPositions.current.set(visiblePath, window.scrollY);
    setSelected(href);
    target.current = href;
    clearTimeout(timer.current);
    // A burst paints every selection, but only settled tabs need browser history entries.
    const remaining = 950 - (performance.now() - lastWrite.current);
    if (remaining <= 0) commit();
    else timer.current = setTimeout(commit, Math.max(180, remaining));
    return true;
  };
  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-pig-navigation-ready', '');
    document.dispatchEvent(new Event('pig-navigation-ready'));
    const earlyPlayer = document.querySelector('pig-music-player[data-early-music]');
    if (earlyPlayer && location.pathname === '/') {
      earlyPlayer.removeAttribute('data-early-music');
      setSelected('/listen');
      target.current = '/listen';
      commit();
    }
    return () => document.documentElement.removeAttribute('data-pig-navigation-ready');
  }, [commit]);
  return { path: visiblePath, switchService };
}
