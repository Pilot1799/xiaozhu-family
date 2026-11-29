'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ShortDramaItem } from '@/lib/pig-short-drama';
export default function PigShortDramaCard({item,rank}:{item:ShortDramaItem;rank?:number}) {
  const [failed,setFailed]=useState(false);
  const href='/play?'+new URLSearchParams({source:item.source,id:item.id,title:item.title,stitle:item.title,stype:'tv',year:item.year});
  return <Link href={href} className='group min-w-0' aria-label={'播放 '+item.title}>
    <div className='relative aspect-[2/3] overflow-hidden rounded-2xl bg-[var(--ui-raised)] shadow-sm transition-transform group-hover:-translate-y-1'>
      {!failed&&item.cover?<img src={item.cover} alt={item.title} loading='lazy' referrerPolicy='no-referrer' onError={()=>setFailed(true)} className='h-full w-full object-cover'/>:<div className='flex h-full items-center justify-center p-4 text-center text-sm text-[var(--ui-accent)]'>{item.title}</div>}
      {rank&&<span className='absolute left-2 top-2 rounded-lg bg-[var(--ui-action)] px-2 py-1 text-xs font-bold text-white'>#{rank}</span>}
      {item.remarks&&<span className='absolute bottom-0 left-0 right-0 truncate bg-gradient-to-t from-black/80 to-transparent px-2 pb-2 pt-5 text-[11px] text-white'>{item.remarks}</span>}
    </div><p className='mt-3 line-clamp-2 text-sm font-medium leading-5'>{item.title}</p>
  </Link>;
}
