import {songKey} from './music-core.mjs';

// Browsing a different list must not change what plays next.
export function createPlaybackQueue({random=Math.random}={}) {
 let list=[],index=-1,mode='sequence',remaining=[],history=[],cursor=-1;
 function reset(){remaining=[];history=index<0?[]:[index];cursor=history.length-1;}
 function refill(){
  remaining=list.map((_,i)=>i).filter(i=>i!==index);
  for(let i=remaining.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[remaining[i],remaining[j]]=[remaining[j],remaining[i]];}
 }
 return {
  replace(songs,selected=songs[0]){list=[...songs];index=list.findIndex(s=>songKey(s)===songKey(selected||{}));if(index<0&&selected){list=[selected];index=0;}reset();return list[index];},
  select(at){if(!Number.isInteger(at)||at<0||at>=list.length)return null;index=at;reset();return list[index];},
  setMode(value){if(!['sequence','shuffle'].includes(value))throw new RangeError('Unknown playback mode');if(mode!==value){mode=value;reset();}return mode;},
  peekNext(){
   if(list.length<2 || mode==='sequence')return list[(index+1)%list.length];
   if(cursor<history.length-1)return list[history[cursor+1]];
   if(!remaining.length)refill();
   return list[remaining[remaining.length-1]];
  },
  get index(){return index;},
  nextUntried(failed){
   if(failed.size>=list.length)return null;
   let song;
   do{song=this.step(1);}while(failed.has(index));
   return song;
  },
  step(direction){
   if(!list.length)return null;
   if(mode==='sequence'){index=(index+direction+list.length)%list.length;return list[index];}
   if(direction<0){if(cursor>0)index=history[--cursor];return list[index];}
   if(cursor<history.length-1){index=history[++cursor];return list[index];}
   if(list.length===1)return list[index];
   if(!remaining.length)refill();
   index=remaining.pop();history.push(index);if(history.length>2000)history.shift();cursor=history.length-1;
   return list[index];
  },
  snapshot(){return {list:[...list],index,mode};},
  clear(){list=[];index=-1;reset();}
 };
}

export function chartCategory(name) {
 if(/欧美|日韩|法国|英国|美国|德国|意大利|西班牙|日本|韩国|日语|韩语|英语|英文|全球|世界|billboard|UK|Beatport|Oricon/i.test(name))return '全球';
 if(/国风|古风|粤语|国语|华语|中文|内地|港台|台湾|香港/.test(name))return '华语';
 if(/摇滚|民谣|爵士|电音|电子|说唱|嘻哈|古典|轻音乐|R&B|RAP|DJ|ACG|纯音/i.test(name))return '曲风';
 if(/影视|电影|综艺|动漫|游戏|运动|车载|睡|治愈|网络|短视频|热搜|抖音|快手|BGM/i.test(name))return '场景';
 return '精选';
}
