'use client';
import {preferPlayable} from '../../public/pig-music/quality.mjs';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import PageLayout from '@/components/PageLayout';
import PigVideoSearch from '@/components/PigVideoSearch';
import PigPoster from '@/components/PigPoster';
import ContinueWatching from '@/components/ContinueWatching';
import { CatalogItem, catalogBoards } from '@/lib/pig-catalog';
type Board = { key: string; title: string; caption: string; items: CatalogItem[] };
export type InitialCatalog = {boards: Board[]; at: number};
export default function PigHomeCatalog({active = true, initialCatalog}: {active?: boolean; initialCatalog?: InitialCatalog}) {
  const [boards, setBoards] = useState<Board[]>(initialCatalog?.boards || []);
  const [failed, setFailed] = useState(false);
  const lastRead = useRef(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    async function refresh() {
      if (Date.now() - lastRead.current < 300_000) return;
      let base: Board[] = [];
      if (!lastRead.current && initialCatalog?.boards.some(board => board.items.length)) {
        base = initialCatalog.boards;
        lastRead.current = initialCatalog.at;
      }
      const seed = document.getElementById('pig-home-snapshot');
      if (!lastRead.current && seed?.textContent) {
        try {
          const saved = JSON.parse(seed.textContent);
          if (Array.isArray(saved.boards) && saved.boards.some((b: Board) => b.items.length)) {
            base = saved.boards;
            setBoards(base);
            lastRead.current = Number(saved.at) || 0;
          }
        } catch { /* Older installed builds can use the endpoint. */ }
      }
      if (!base.length || Date.now() - lastRead.current >= 300_000) {
        try {
          const response = await fetch('/api/home-cache', {signal: controller.signal});
          if (!response.ok) throw new Error('Catalog unavailable');
          base = (await response.json()).boards;
          if (controller.signal.aborted || !base?.length) return;
          setBoards(base);
          lastRead.current = Date.now();
          setFailed(false);
        } catch { if (!controller.signal.aborted) setFailed(true); return; }
      }
      const items = base.filter(b => !b.key.includes('rated') && !b.key.includes('new')).flatMap(b => b.items);
      try {
        const ranked: CatalogItem[] = await preferPlayable('video', items, (item: CatalogItem) => item.title);
        const order = new Map(ranked.map((item, i) => [item, i]));
        if (!controller.signal.aborted) setBoards(base.map(b => ({...b,
          items: [...b.items].sort((a, c) => (order.get(a) ?? 0) - (order.get(c) ?? 0))
        })));
      } catch { /* Rankings already on screen remain usable. */ }
    }
    void refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {controller.abort(); document.removeEventListener('visibilitychange', onVisible);};
  }, [active, initialCatalog]);
  const anchors: Record<string,string> = {'movie-hot':'movie','tv-hot':'tv','show':'show','anime':'anime'};
  return <PageLayout activePath='/'>
    <div className='pig-home mx-auto max-w-6xl px-5 py-5'>
      <PigVideoSearch showCategories />
      <ContinueWatching />
      {!boards.length && <p role='status' className='py-12 text-center text-sm text-gray-500'>{failed ? '榜单暂未更新，可以进入片库或搜索喜欢的影片。' : '正在打开今日片单…'}</p>}
      {boards.map(board => <section key={board.key} id={'category-'+(anchors[board.key] || board.key)} className='pig-category-section'>
        <div className='mb-5 flex items-end justify-between gap-3'><div><h2 className='text-2xl font-semibold'>{board.title}</h2></div><Link prefetch={false} href={'/browse?board='+board.key} className='shrink-0 rounded-full border border-black/10 px-3 py-2 text-xs text-[var(--ui-accent)] dark:border-white/15 dark:text-green-300'>查看更多 ↗</Link></div>
        <div className='grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6'>{board.items.map((item,i) => <PigPoster priority={board.key === 'movie-hot' && i < 3} eager={board.key === 'movie-hot'} key={item.id || item.title} item={item} kind={catalogBoards.find(b=>b.key===board.key)?.type} rank={board.key.includes('rated') || board.key.includes('new') ? i+1 : undefined}/>)}</div>
        {!board.items.length && <p className='py-5 text-sm text-gray-500'>这份片单正在更新，稍后再来看看。</p>}
      </section>)}
    </div>
  </PageLayout>;
}
