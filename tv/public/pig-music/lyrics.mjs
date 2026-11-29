export function parseLyrics(value) {
 const raw=String(value||'').replace(/^\uFEFF/,'').slice(0,180000);
 const offset=Number(raw.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1]||0)/1000;
 const timed=[],plain=[];
 for(const line of raw.split(/\r?\n/)){
  const tags=[...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
  const text=line.replace(/\[[^\]]*\]/g,'').trim();
  if(!text)continue;
  if(tags.length)for(const tag of tags){if(Number(tag[2])<60)timed.push({time:Math.max(0,Number(tag[1])*60+Number(tag[2])+Number('0.'+(tag[3]||'0'))-offset),text});}
  else plain.push({time:null,text});
 }
 return timed.length?timed.sort((a,b)=>a.time-b.time):plain;
}
export function lyricIndex(lines,time){let result=-1;for(let i=0;i<lines.length;i++){if(lines[i].time===null||lines[i].time>time)break;result=i;}return result;}
