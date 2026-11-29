'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { CatalogItem } from '@/lib/pig-catalog';
// Remember cards that have entered the scroll window so a fast swipe cannot
// leave their requests indefinitely deferred by native lazy loading.
let observer: IntersectionObserver | undefined;
const approaching = new WeakMap<Element, () => void>();
type ImageProps = {src:string; title:string; eager:boolean; priority:boolean; sheet?:CatalogItem['posterSheet']};
function PosterImage({src, title, eager, priority, sheet}: ImageProps) {
  const image = useRef<HTMLImageElement>(null);
  const [near, setNear] = useState(eager);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // A server-rendered image can finish (including a 503) before hydration attaches onError.
    const el = image.current;
    if (el?.complete && el.naturalWidth === 0) setFailed(true);
  }, [attempt]);
  useEffect(() => {
    const el = image.current?.parentElement;
    if (!el || sheet || near || !('IntersectionObserver' in window)) return;
    observer ||= new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) approaching.get(entry.target)?.();
    }, {rootMargin:'750px 0px'});
    approaching.set(el, () => setNear(true));
    observer.observe(el);
    return () => { observer?.unobserve(el); approaching.delete(el); };
  }, [near, attempt, sheet]);
  useEffect(() => {
    if (!failed || attempt >= 2) return;
    const retry = window.setTimeout(() => {setFailed(false); setAttempt(n => n + 1);}, attempt === 0 ? 650 : 1800);
    return () => window.clearTimeout(retry);
  }, [failed, attempt]);
  if (failed && attempt >= 2 && sheet) return <PosterImage src={src} title={title} eager priority={priority} />;
  if (failed && attempt >= 2) return <div className='flex h-full items-center justify-center p-4 text-center'>{title}</div>;
  return <img key={attempt} ref={image} src={sheet?.src || src} referrerPolicy="no-referrer" alt={title}
    loading={sheet || eager || near ? 'eager' : 'lazy'} decoding="async" {...{fetchpriority:priority ? 'high' : sheet && !eager ? 'low' : 'auto'}}
    style={sheet ? {position:'absolute', width:'400%', height:'300%', maxWidth:'none',
      left:-(sheet.slot % 4) * 100 + '%', top:-Math.floor(sheet.slot / 4) * 100 + '%'} : undefined}
    onError={() => setFailed(true)} className="h-full w-full object-cover" />;
}
export default function PigPoster({item, rank, kind = 'movie', priority = false, eager = false}: {item: CatalogItem; rank?: number; priority?: boolean; eager?: boolean; kind?: 'movie'|'tv'}) {
  return <Link prefetch={false} href={'/play?' + new URLSearchParams({title:item.title,stitle:item.title,stype:kind,year:item.year||'',prefer:'true'})} className='group min-w-0' aria-label={'播放 ' + item.title}>
    <div className='relative aspect-[2/3] overflow-hidden rounded-2xl bg-[var(--ui-raised)] shadow-sm transition-transform duration-300 group-hover:-translate-y-1 dark:bg-gray-800'>
      {item.cover ? <PosterImage key={item.posterSheet?.src || item.cover} src={item.cover} sheet={item.posterSheet} title={item.title} eager={eager || priority} priority={priority} /> : <div className='flex h-full items-center justify-center p-4 text-center'>{item.title}</div>}
      {Number(item.rate) > 0 && <span className='absolute right-2 top-2 rounded-lg bg-black/75 px-2 py-1 text-xs font-bold text-white'>豆瓣 {Number(item.rate).toFixed(1)}</span>}
      {rank && <span className='absolute bottom-0 left-2 text-4xl font-black italic text-white drop-shadow-lg'>{String(rank).padStart(2, '0')}</span>}
    </div><p className='mt-3 line-clamp-2 text-sm font-medium leading-5'>{item.title}</p>
  </Link>;
}
