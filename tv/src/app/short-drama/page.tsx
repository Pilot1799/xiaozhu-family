'use client';
import { useEffect, useRef, useState } from 'react';
import PageLayout from '@/components/PageLayout';
import PigVideoSearch from '@/components/PigVideoSearch';
import PigShortDramaCard from '@/components/PigShortDramaCard';
import { ShortDramaItem, ShortDramaPage } from '@/lib/pig-short-drama';
export default function ShortDrama() {
  const [category,setCategory]=useState('all'),[ranking,setRanking]=useState(false),[page,setPage]=useState(1);
  const [data,setData]=useState<ShortDramaPage|null>(null),[items,setItems]=useState<ShortDramaItem[]>([]),[busy,setBusy]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  const first=useRef(true);
  useEffect(()=>{if(first.current){first.current=false;setRanking(new URLSearchParams(window.location.search).get('rank')==='1');}},[]);
  useEffect(()=>{
    const controller=new AbortController();setBusy(true);setError('');
    fetch('/api/short-drama?'+new URLSearchParams({category,page:String(page),rank:ranking?'1':'0'}),{signal:controller.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||'暂时无法打开片单');return d as ShortDramaPage;}).then(d=>{setData(d);setItems(old=>page===1?d.items:Array.from(new Map([...old,...d.items].map(i=>[i.key,i])).values()));}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return ()=>controller.abort();
  },[category,page,ranking,retry]);
  function change(nextCategory:string,nextRanking:boolean){if(nextCategory===category&&nextRanking===ranking)return;setCategory(nextCategory);setRanking(nextRanking);setPage(1);setItems([]);}
  return <PageLayout activePath='/short-drama'><div className='pig-home mx-auto max-w-6xl px-5 py-5'>
    <PigVideoSearch />
    <nav className='category-cards' aria-label='短剧栏目'>
      <button aria-pressed={!ranking} onClick={()=>change(category,false)}>全部短剧</button>
      <button aria-pressed={ranking} onClick={()=>change(category,true)}>排行榜</button>
    </nav>
    <nav className='category-cards catalog-tabs' aria-label='短剧分类'>
      {(data?.categories||[{key:'all',name:'全部',count:0}]).filter(c=>c.key==='all'||c.count>0).map(c=><button key={c.key} aria-pressed={category===c.key} onClick={()=>change(c.key,ranking)}>{c.name}</button>)}
    </nav>
    <div className='mb-5'><h1 className='text-xl font-semibold'>{ranking?'近期更新榜':'短剧片单'}</h1><p className='mt-1 text-xs text-gray-500'>{ranking?'按片源最近更新时间排序':'同名短剧合并展示'}{data?` · ${data.total} 部`:''}</p></div>
    {error&&<div role='alert' className='rounded-xl bg-[var(--ui-raised)] p-4 text-sm'>{error}<button onClick={()=>setRetry(v=>v+1)} className='ml-4 underline'>重试</button></div>}
    <div className='grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4 lg:grid-cols-6'>{items.map((item,i)=><PigShortDramaCard key={item.key} item={item} rank={ranking?i+1:undefined}/>)}</div>
    {busy&&<p role='status' className='py-8 text-center text-sm text-gray-500'>正在打开短剧片单…</p>}
    {!busy&&!error&&!items.length&&<p className='py-8 text-center text-sm text-gray-500'>这个分类正在更新，也可以搜索剧名。</p>}
    {!busy&&data?.hasMore&&<div className='py-8 text-center'><button onClick={()=>setPage(p=>p+1)} className='min-h-11 rounded-full border border-[var(--ui-accent)]/30 px-8 py-3 text-sm text-[var(--ui-accent)]'>查看更多短剧</button></div>}
  </div></PageLayout>;
}
