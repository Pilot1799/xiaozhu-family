import {parseLyrics,lyricIndex} from './lyrics.mjs';

export function createSongDetail({audio,api,safeImage,onAdd,onNext,onPrevious,document=globalThis.document}) {
 const $=id=>document.getElementById(id),dialog=$('song-detail'),linesBox=$('lyric-lines');
 let song=null,rows=[],active=-2,loaded='',request=0,showLyrics=false,manualUntil=0;
 const cache=new Map(),key=s=>s.source+'_'+s.songmid;
 const time=value=>Number.isFinite(value)?Math.floor(value/60)+':'+String(Math.floor(value%60)).padStart(2,'0'):'0:00';
 function sync(){
  const playing=!audio.paused&&!audio.ended;
  dialog.classList.toggle('is-playing',playing);
  $('detail-play').textContent=playing?'Ⅱ':'▶';$('detail-play').setAttribute('aria-label',playing?'暂停':'播放');
  $('detail-elapsed').textContent=time(audio.currentTime);$('detail-duration').textContent=time(audio.duration);
  $('detail-seek').disabled=!Number.isFinite(audio.duration)||!audio.duration;
  $('detail-seek').max=Number.isFinite(audio.duration)?audio.duration:1;
  $('detail-seek').value=audio.currentTime||0;
  if(!dialog.open||!showLyrics)return;
  const index=lyricIndex(rows,audio.currentTime);
  if(index!==active){for(const [i,line] of [...linesBox.children].entries()){line.classList.toggle('current-line',i===index);line.setAttribute('aria-current',i===index?'true':'false');}active=index;}
  const current=linesBox.children[index];
  if(current&&Date.now()>manualUntil){const target=current.offsetTop-linesBox.offsetTop-linesBox.clientHeight/2+current.clientHeight/2;if(Math.abs(linesBox.scrollTop-target)>5)linesBox.scrollTo({top:Math.max(0,target),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});}
 }
 function drawLyrics(lines){
  rows=lines;active=-2;linesBox.replaceChildren();
  for(const row of rows){const line=document.createElement(row.time===null?'p':'button');line.textContent=row.text;line.className='lyric-line';if(row.time!==null){line.type='button';line.onclick=()=>{if(Number.isFinite(audio.duration)){audio.currentTime=Math.min(row.time,audio.duration);manualUntil=0;sync();}};}linesBox.append(line);}
  $('lyric-state').textContent=rows.length?'':'这首歌暂时没有歌词，先听听旋律吧。';sync();
 }
 async function loadLyrics(){
  if(!song||loaded===key(song))return;
  const id=key(song),owner=++request;loaded=id;rows=[];active=-2;linesBox.replaceChildren();$('lyric-state').textContent='正在寻找歌词…';
  if(cache.has(id)){drawLyrics(cache.get(id));return;}
  try{
   const params=new URLSearchParams({source:song.source,songmid:song.songmid,name:song.name,singer:song.singer||'',hash:song.hash||song.meta?.hash||'',interval:String(song.interval||song.meta?.interval||''),preferLocal:'0'});
   const result=await api('music/lyric?'+params,undefined,18000);
   if(owner!==request)return;
   const value=typeof result==='string'?result:result.lyric||result.lrc||result.lyrics||result.data?.lyric||'';
   const lines=parseLyrics(typeof value==='string'?value:'');
   if(lines.length){cache.set(id,lines);if(cache.size>30)cache.delete(cache.keys().next().value);}
   drawLyrics(lines);
  }catch{if(owner===request){loaded='';$('lyric-state').textContent='歌词暂时没有加载成功，点下方重试。';$('lyric-retry').hidden=false;}}
 }
 function toggleLyrics(value){showLyrics=value;dialog.classList.toggle('shows-lyrics',value);$('record-stage').hidden=value;$('lyrics-stage').hidden=!value;$('detail-toggle').textContent=value?'◉ 返回唱片':'☰ 查看歌词';$('detail-toggle').setAttribute('aria-pressed',String(value));if(value){manualUntil=0;void loadLyrics();sync();}}
 function update(next){
  song=next;request++;loaded='';rows=[];active=-2;
  $('detail-title').textContent=next.name;$('detail-artist').textContent=next.singer||'未知歌手';$('detail-album').textContent=next.albumName||'把时间，留给喜欢的声音。';
  $('detail-cover').src=safeImage(next.img);$('detail-cover').onerror=()=>{$('detail-cover').onerror=null;$('detail-cover').src='/pig-music/logo.svg';};
  $('detail-disc').style.animationName='none';requestAnimationFrame(()=>{$('detail-disc').style.animationName='';});
  $('lyric-retry').hidden=true;sync();if(dialog.open&&showLyrics)void loadLyrics();
 }
 function open(){if(!song)return;dialog.showModal();document.documentElement.classList.add('detail-open');toggleLyrics(false);sync();}
 $('detail-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>document.documentElement.classList.remove('detail-open'));
 $('record-toggle').onclick=()=>toggleLyrics(true);$('detail-toggle').onclick=()=>toggleLyrics(!showLyrics);
 $('detail-play').onclick=()=>{if(audio.paused)audio.play().catch(()=>{});else audio.pause();};
 $('detail-seek').oninput=()=>{audio.currentTime=Number($('detail-seek').value);manualUntil=0;sync();};
 $('detail-add').onclick=()=>{dialog.close();onAdd(song);};
 $('detail-next').onclick=onNext;$('detail-previous').onclick=onPrevious;
 $('lyric-retry').onclick=()=>{$('lyric-retry').hidden=true;void loadLyrics();};
 linesBox.addEventListener('wheel',()=>manualUntil=Date.now()+4000,{passive:true});linesBox.addEventListener('touchstart',()=>manualUntil=Date.now()+4000,{passive:true});
 for(const event of ['play','pause','ended','timeupdate','durationchange','loadedmetadata','emptied'])audio.addEventListener(event,sync);
 return {open,update};
}
