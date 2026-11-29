/** @jest-environment ./test/node-web-environment.cjs */
import { GET as image } from '@/app/api/image-proxy/route';
import { GET as catalog } from '@/app/api/douban/route';
import { readCatalogCover } from './pig-cover.server';
import { catalogPage } from './pig-catalog.server';
jest.mock('@/lib/config',()=>({getCacheTime:jest.fn(async()=>300)}));
jest.mock('@/lib/pig-cover.server',()=>({catalogCover:jest.fn(async(v:string)=>v),readCatalogCover:jest.fn(async()=>Buffer.from([255,216,255,0]))}));
jest.mock('@/lib/pig-catalog.server',()=>({catalogPage:jest.fn(async(_key:string,page:number)=>({items:Array.from({length:30},(_,i)=>({id:String((page-1)*30+i),title:'Test',cover:'/api/home-cover?id='+'a'.repeat(64),rate:'8.5'})),hasMore:true,updatedAt:''}))}));
const request=(path:string)=>new Request('https://home.example.test'+path);
beforeEach(()=>jest.clearAllMocks());
test('native posters reuse a registered cover, external posters redirect without a server fetch',async()=>{
  const cached=await image(request('/api/image-proxy?url='+encodeURIComponent('/api/home-cover?id='+'a'.repeat(64))));
  expect(cached.status).toBe(200);expect(cached.headers.get('Content-Type')).toBe('image/jpeg');
  expect(readCatalogCover).toHaveBeenCalledWith('a'.repeat(64));
  jest.clearAllMocks();
  const direct=await image(request('/api/image-proxy?url='+encodeURIComponent('https://images.example.com/poster.jpg')));
  expect(direct.status).toBe(302);expect(direct.headers.get('Location')).toBe('https://images.example.com/poster.jpg');
  expect(readCatalogCover).not.toHaveBeenCalled();
});
test.each(['http://127.0.0.1/a.jpg','http://169.254.169.254/a.jpg','https://localhost/a.jpg','https://x.local/a.jpg','file:///secret.jpg','https://video.example.com/movie.m3u8','https://user:pass@images.example.com/a.jpg'])('native image endpoint rejects non-cover target %s',async(url)=>{
  expect((await image(request('/api/image-proxy?url='+encodeURIComponent(url)))).status).toBe(404);
  expect(readCatalogCover).not.toHaveBeenCalled();
});
test('native catalog reuses and slices website cache across a page boundary',async()=>{
  const r=await catalog(request('/api/douban?type=movie&tag='+encodeURIComponent('热门')+'&pageSize=16&pageStart=24'));
  expect(r.status).toBe(200);const body=await r.json();expect(body.list).toHaveLength(16);expect(body.list[0].id).toBe('24');expect(body.list[15].id).toBe('39');expect(body.list[0].rate).toBe('8.5');
  expect(catalogPage).toHaveBeenCalledTimes(2);
  expect(r.headers.get('Cache-Control')).toContain('private');
});
test.each(['pageSize=NaN','pageSize=500','pageStart=-1','pageStart=10000'])('native catalog bounds request %s before any upstream call',async(params)=>{
  expect((await catalog(request('/api/douban?type=movie&tag='+encodeURIComponent('热门')+'&'+params))).status).toBe(400);expect(catalogPage).not.toHaveBeenCalled();
});
