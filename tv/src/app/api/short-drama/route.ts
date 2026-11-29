import { readFile } from 'fs/promises';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { selectShortDramaPage, shortDramaCategories, ShortDramaItem } from '@/lib/pig-short-drama';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const p=request.nextUrl.searchParams;
  try {
    // Validate before reading the fixed metadata snapshot; no upstream URL input.
    selectShortDramaPage([],p.get('category')||'all',Number(p.get('page')||1),false);
    const file=path.join(path.dirname(process.env.HOME_CACHE_FILE||'/var/lib/moontvplus/home-cache.json'),'short-drama-cache.json');
    const data=JSON.parse(await readFile(file,'utf8')) as {items:ShortDramaItem[];updatedAt:string};
    const result=selectShortDramaPage(data.items,p.get('category')||'all',Number(p.get('page')||1),p.get('rank')==='1');
    return NextResponse.json({...result,updatedAt:data.updatedAt,categories:shortDramaCategories.map(([key,name])=>({key,name,count:data.items.filter(i=>key==='all'||i.categories.includes(key)).length}))},{headers:{'Cache-Control':'private, max-age=300'}});
  } catch(error) {
    const invalid=error instanceof Error&&error.message==='Invalid short-drama page';
    return NextResponse.json({error:invalid?'分类或页码无效':'短剧片单正在更新，请稍后重试'}, {status:invalid?400:503});
  }
}
