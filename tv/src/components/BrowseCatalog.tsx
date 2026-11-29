'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import PageLayout from '@/components/PageLayout';
import PigVideoSearch from '@/components/PigVideoSearch';
import PigPoster from '@/components/PigPoster';
import { CatalogItem, catalogBoards } from '@/lib/pig-catalog';
type Preview = {items: CatalogItem[]; hasMore: boolean; updatedAt: string};
export default function BrowseCatalog({boardKey, initial}: {boardKey: string; initial?: Preview}) {
  const board = catalogBoards.find(b => b.key === boardKey) || catalogBoards[0];
  const [items, setItems] = useState<CatalogItem[]>(initial?.items || []); const [page, setPage] = useState(1);
  const [more, setMore] = useState(initial?.hasMore || false); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (page === 1 && !retry && initial?.items.length && Date.now() - Date.parse(initial.updatedAt) < 6 * 3600000) return;
    const controller = new AbortController(); setBusy(true); setError('');
    fetch(`/api/catalog?board=${board.key}&page=${page}`, { signal: controller.signal }).then(async r => { const data = await r.json(); if (!r.ok) throw new Error(data.error); return data; }).then(data => {
      if (controller.signal.aborted) return;
      setItems(old => page === 1 ? data.items : [...old, ...data.items.filter((item: CatalogItem) => !old.some(o => o.id === item.id))]); setMore(data.hasMore);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message || '暂时无法加载'); }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [board.key, initial, page, retry]);
  return <PageLayout activePath='/browse'><div className='pig-home mx-auto max-w-6xl px-5 py-5'>
    <PigVideoSearch />
    <nav aria-label='片库分类' className='category-cards catalog-tabs'>
      {catalogBoards.map(b => <Link prefetch={false} key={b.key} href={'/browse?board='+b.key} aria-current={b.key===board.key?'page':undefined}>{b.title}</Link>)}
    </nav>
    <div className='mb-5'><h1 className='text-3xl font-bold'>{board.title}</h1><p className='mt-2 text-sm text-gray-500'>{board.caption}</p></div>
    <div className='grid grid-cols-3 gap-x-4 gap-y-8 sm:grid-cols-4 lg:grid-cols-6'>{items.map((item, i) => <PigPoster eager={i < 12} priority={i < 3} key={item.id} item={item} kind={board.type} rank={board.key.includes('rated') || board.key.includes('new') ? i + 1 : undefined} />)}</div>
    {error && <div role='status' className='py-8 text-center text-sm text-gray-500'>{error}<button onClick={() => setRetry(n => n + 1)} className='ml-4 underline'>重试</button></div>}
    <div className='py-10 text-center'>{busy ? <p role='status' className='text-sm text-gray-500'>正在加载片单…</p> : more && !error ? <button onClick={() => setPage(p => p + 1)} className='rounded-full bg-[var(--ui-action)] px-8 py-3 text-white'>加载更多</button> : items.length > 0 && !error ? <p className='text-sm text-gray-400'>这份片单已经看完，换个分类继续发现。</p> : null}</div>
  </div></PageLayout>;
}
