import type {PlayRecord} from './db.client';
import {recentWorks,watchCaption} from './watch-history';
import {matchLabel,matchingEpisode} from './playback-episode';
const record:PlayRecord={title:'现在就出发第二季',year:'2024',index:22,total_episodes:46,source_name:'甲',cover:'',play_time:167,total_time:4000,save_time:10};
test('keeps latest rewatch across lines, retains underlying keys, and never mutates the old records',()=>{
  const rows={first:record,second:{...record,index:1,total_episodes:49,save_time:30},special:{...record,title:record.title+'特别篇'},season:{...record,title:'现在就出发第一季'}};
  const before=JSON.stringify(rows),result=recentWorks(rows);
  expect(result).toHaveLength(3);expect(result[0].index).toBe(1);expect(result[0].sourceKeys).toEqual(['second','first']);expect(JSON.stringify(rows)).toBe(before);
  expect(watchCaption({...record,total_episodes:1})).toBe('继续播放 · 2:47');
});
test('limits works after grouping and includes the older line of retained works',()=>{
  const rows=Object.fromEntries(Array.from({length:12},(_,i)=>[String(i),{...record,title:'电影'+i,save_time:i}]));
  const works=recentWorks({...rows,old:{...rows['11'],save_time:0}});
  expect(works).toHaveLength(10);expect(works[0].sourceKeys).toEqual(['11','old']);expect(works[works.length-1].title).toBe('电影2');
});
test('matches dated episodes across display formats; rejects a duplicated or mismatched episode',()=>{
  const to=(labels:string[])=>({episodes_titles:labels,episodes:labels.map((s,i)=>s+i)});
  expect(matchLabel('2025-01-02上',to(['20250102下','20250102上']))).toBe(1);
  expect(matchingEpisode(to(['第06期下']),to(['第6期上','第6期下']),0)).toBe(1);
  expect(matchLabel('特别篇',to(['特别篇','特别篇']))).toBe(-1);
});
