import { groupFilms } from './pig-search';
import { SearchResult } from './types';
const row = (patch: Partial<SearchResult>): SearchResult => ({ id: '1', source: 'a', title: '切尔诺贝利', year: '2019', source_name: 'A', poster: '', episodes: ['https://a.example/1.m3u8'], episodes_titles: [], type_name: '欧美剧', ...patch });
test('merges the same Douban title across mistyped years and first-season aliases', () => {
  const groups = groupFilms([row({ source:'a', year:'2025', douban_id:27098632 }), row({ source:'b', douban_id:27098632 }), row({ source:'c', title:'切尔诺贝利第一季' }), row({ source:'d', title:'切尔诺贝利2019' })]);
  expect(groups).toHaveLength(1); expect(groups[0].sources).toHaveLength(4); expect(groups[0].year).toBe('2019');
});
test('keeps different films, seasons, and unrelated titles with a bad ID separate', () => {
  const groups = groupFilms([row({ douban_id:1 }), row({source:'b',title:'切尔诺贝利第二季',year:'2026',douban_id:2}), row({source:'c', title:'抢救切尔诺贝利',douban_id:1})]);
  expect(groups).toHaveLength(3);
});
test('deduplicates sources and merges language variants without deleting their choices', () => {
  const a = row({title:'切尔诺贝利：深渊',type_name:'电影',douban_id:34966152});
  const groups=groupFilms([a,a,row({source:'b',title:'切尔诺贝利：深渊（国语版）',type_name:'电影',douban_id:34966152})]);
  expect(groups).toHaveLength(1); expect(groups[0].sources).toHaveLength(2);
});

test('merges identical title and year despite a mistyped ID and keeps drama films as movies', () => {
 const groups=groupFilms([row({type_name:'剧情片',douban_id:34966152}),row({source:'b',type_name:'剧情片',douban_id:26214079}),row({source:'c',type_name:'剧情片',douban_id:0})]);
 expect(groups).toHaveLength(1); expect(groups[0].kind).toBe('movie'); expect(groups[0].sources).toHaveLength(3);
});

test('season search includes alternate catalogues without mixing other seasons', async () => {
  const { searchCatalog } = await import('./pig-search');
  const hit = row({ id:'season2', source:'a', title:'现在就出发 第二季' });
  const extra = { ...hit, source:'b', title:'现在就出发第二季' };
  const load = jest.fn(async (q: string) => q === '现在就出发' ? [hit, extra, { ...hit, id:'s3', title:'现在就出发第三季' }] : [hit]);
  const result = await searchCatalog('现在就出发 第二季', load);
  expect(result.map(v => v.source)).toEqual(['a','b']);
  expect(load.mock.calls).toHaveLength(2);
});
