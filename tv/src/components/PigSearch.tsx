'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FilmGroup, filmTitle, groupFilms, searchCatalog } from '@/lib/pig-search';
import { checkPlayback } from '@/lib/playback-health.client';
import { SearchResult } from '@/lib/types';
import PageLayout from './PageLayout';
import PigVideoSearch from './PigVideoSearch';

function FilmCard({ group, best }: { group: FilmGroup; best: SearchResult }) {
  const posters = Array.from(new Set([best.poster, ...group.sources.map(s => s.poster)].filter(Boolean)));
  const [posterIndex, setPosterIndex] = useState(0);
  const [meta, setMeta] = useState<{ title?: string; year?: string; rating?: { value: number }; pic?: { large?: string } } | null>(null);
  const ids = group.sources.filter(s => Number(s.douban_id) > 0).map(s => s.douban_id!);
  const id = ids.sort((a,b) => ids.filter(n => n === b).length - ids.filter(n => n === a).length)[0];
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    fetch('/api/douban/detail?id=' + id, { signal: controller.signal }).then(r => r.ok ? r.json() : null).then(setMeta).catch(() => {});
    return () => controller.abort();
  }, [id]);
  const images = meta?.pic?.large ? [meta.pic.large, ...posters] : posters;
  const params = new URLSearchParams({ source: best.source, id: best.id, title: best.title, stitle: group.title, stype: group.kind, year: group.year });
  const save = () => {
    try {
      const rows = [best, ...group.sources.filter(s => s !== best)].map(s => ({ ...s, poster: images[posterIndex] || s.poster || '' }));
      sessionStorage.setItem('search_cache_direct_v2_' + group.title.trim(), JSON.stringify({ status: 'complete', results: rows, query: group.title, updatedAt: Date.now() }));
    } catch { /* Playback can fetch its own details. */ }
  };
  return <Link href={'/play?' + params} onClick={save} className='group min-w-0' aria-label={'播放 ' + (meta?.title || group.title)}>
    <div className='relative aspect-[2/3] overflow-hidden rounded-2xl bg-[#e9e4d8] shadow-sm transition-transform group-hover:-translate-y-1 dark:bg-gray-800'>
      {images[posterIndex] ? <img src={images[posterIndex]} alt={meta?.title || group.title} referrerPolicy='no-referrer' loading='lazy' onError={() => setPosterIndex(n => n + 1)} className='h-full w-full object-cover' /> : <div className='flex h-full items-center justify-center p-5 text-center text-[#61735b]'>{group.title}</div>}
      {Number(meta?.rating?.value) > 0 && <span className='absolute right-2 top-2 rounded-lg bg-[#faf7ef]/95 px-2 py-1 text-xs font-bold text-[#61735b]'>豆瓣 {meta!.rating!.value.toFixed(1)}</span>}
      <span className='absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-1 text-[11px] text-white'>{group.kind === 'tv' ? `${best.episodes.length} 集` : '电影'}</span>
    </div>
    <h2 className='mt-3 line-clamp-2 text-sm font-semibold'>{meta?.title || group.title}</h2>
    <p className='mt-1 text-xs text-gray-500'>{meta?.year || group.year} · {group.kind==='movie'?'电影':'剧集'}</p>
  </Link>;
}

export default function PigSearch() {
  const params = useSearchParams(); const query = (params.get('q') || '').trim();
  const [retry, setRetry] = useState(0);
  const [cards, setCards] = useState<Array<{ group: FilmGroup; best: SearchResult }>>([]);
  const [busy, setBusy] = useState(Boolean(query)); const [error, setError] = useState(''); const [checked, setChecked] = useState(0);
  const [total, setTotal] = useState(0);
  useEffect(() => {
    setCards([]); setError(''); setChecked(0); setTotal(0);
    if (!query) return;
    const controller = new AbortController(); setBusy(true);
    (async () => {
      try {
        const rows = await searchCatalog(query, async term => {
          const response = await fetch('/api/search?q=' + encodeURIComponent(term), { signal: controller.signal, cache: 'no-store' });
          if (!response.ok) throw new Error('搜索暂时没有响应，请重试');
          return (await response.json()).results || [];
        });
        const groups = groupFilms(rows.filter((row: SearchResult) => filmTitle(row.title).includes(filmTitle(query)))).sort((a, b) => Number(filmTitle(b.title) === filmTitle(query)) - Number(filmTitle(a.title) === filmTitle(query)));
        if (controller.signal.aborted) return; setTotal(groups.length);
        let next = 0;
        await Promise.all(Array.from({ length: 3 }, async () => {
          while (next < groups.length && !controller.signal.aborted) {
            const group = groups[next++];
            for (const source of group.sources) {
              if (controller.signal.aborted) return;
              const result = await checkPlayback(source.episodes[0], controller.signal);
              if (result.ok && !controller.signal.aborted) {
                setCards(cards => [...cards, { group, best: source }].sort((a, b) => Number(filmTitle(b.group.title) === filmTitle(query)) - Number(filmTitle(a.group.title) === filmTitle(query))));
                break;
              }
            }
            if (!controller.signal.aborted) setChecked(n => n + 1);
          }
        }));
      } catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '搜索暂不可用'); }
      finally { if (!controller.signal.aborted) setBusy(false); }
    })();
    return () => controller.abort();
  }, [query, retry]);
  return <PageLayout activePath='/search'><div className='pig-home mx-auto max-w-6xl px-5 py-5'>
    <PigVideoSearch query={query} showCategories />
    {query ? <><div className='mb-6 flex items-center justify-between gap-4'><div><h1 className='text-xl font-semibold'>“{query}”的搜索结果</h1><p role='status' className='mt-2 text-sm text-gray-500'>{busy ? total ? `正在准备可播放内容 · ${checked}/${total}` : '正在找片…' : `找到 ${cards.length} 部 · 相同影片已合并`}</p></div><button onClick={() => setRetry(n => n + 1)} className='shrink-0 text-sm text-[#61735b]'>重新查找</button></div>
      {error && <p role='alert' className='my-8 text-gray-500'>{error}</p>}
      <div className='grid grid-cols-3 gap-x-4 gap-y-8 sm:grid-cols-4 lg:grid-cols-6'>{cards.map(card => <FilmCard key={card.group.key} {...card} />)}</div>
      {!busy && !error && !cards.length && <p className='py-16 text-center text-gray-500'>暂未找到当前网络可播放的内容，可以换个片名或稍后重试。</p>}
    </> : <div className='mt-14'><h1 className='text-2xl font-semibold'>今天想看什么？</h1><p className='mt-3 text-gray-500'>按片名搜索，或去片库慢慢挑。</p><Link href='/browse' className='mt-6 inline-block rounded-full border px-5 py-3'>逛逛片库 ↗</Link></div>}
  </div></PageLayout>;
}
