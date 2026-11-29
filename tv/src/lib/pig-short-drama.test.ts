import { selectShortDramaPage, ShortDramaItem } from './pig-short-drama';
const items:ShortDramaItem[]=Array.from({length:120},(_,i)=>({key:String(i).padStart(3,'0'),id:String(i),source:'test',title:'剧'+i,cover:'',year:'2026',remarks:'',updated:i,categories:i%2?['romance']:['fantasy']}));
test('rank follows update time, is capped and paginates without overlapping titles',()=>{
  const first=selectShortDramaPage(items,'all',1,true),second=selectShortDramaPage(items,'all',2,true),last=selectShortDramaPage(items,'all',4,true);
  expect(first.total).toBe(100);expect(first.items[0].id).toBe('119');
  expect(first.items.some(a=>second.items.some(b=>a.id===b.id))).toBe(false);
  expect(last.items).toHaveLength(10);expect(last.hasMore).toBe(false);expect(items[0].id).toBe('0');
});
test('classification keeps only matching items before pagination',()=>{
  const result=selectShortDramaPage(items,'romance',2,false);
  expect(result.total).toBe(60);expect(result.hasMore).toBe(false);
  expect(result.items.every(i=>i.categories.includes('romance'))).toBe(true);
});
test.each([0,41,1.1,NaN,Infinity])('rejects unbounded or malformed page %s',page=>{
  expect(()=>selectShortDramaPage(items,'all',page,false)).toThrow('Invalid short-drama page');
});
test('rejects unknown category',()=>expect(()=>selectShortDramaPage(items,'../../secret',1,false)).toThrow());
