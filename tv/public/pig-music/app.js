import {startAttempt,preferPlayable,playbackFeedback} from './quality.mjs';
import {createMusicMediaSession} from './media-session.mjs';
import {createLocalLibrary} from './local-library.mjs';
import {createPlaybackQueue,chartCategory} from './queue.mjs';
import {createSongDownloader} from './download.mjs';
import {createSongDetail} from './song-detail.mjs';
import {SOURCES,QUALITIES,coverUrl,normalizeSong,mergeSongs,mergePlaylists,songKey,plainSong} from './music-core.mjs';
export function mountMusic(document,fetch,navigate,bootstrap){
const $=s=>document.querySelector(s),audio=$('#audio'),login=$('#login');
const embedded=true,apiBase='/listen-api/',loginHref='/sso/start?next=/listen/';
let musicDenied=false;
let parentCollectionView=null;
let unified=true,checkingAccount=true,session=null,songs=[],current=null,page=1,searchWord='',requestOwner=0,playOwner=0,searchKind='song',playlistTheme='',playlistPage=1,lastDeck='',pendingSong=null,pendingSongs=[],pendingCover='',createdPlaylist=null,activeCollection=null,activeList=null,activeLibrary=null;

const queue=createPlaybackQueue();
let reportStartup=null, queueCollection='';
function showPlaybackFailure(){
 if(!current)return;
 reportStartup?.('failed');
 const failed=current,retry=el('button','重试','detail-retry'),feedback=el('button','反馈这首歌','detail-retry');
 status('这首歌暂时无法播放。 ');
 retry.onclick=()=>playSong(failed);
 feedback.onclick=async()=>{feedback.disabled=true;try{await playbackFeedback('音乐 · '+failed.name+' · '+(failed.singer||''));feedback.textContent='已收到反馈';}
 catch{feedback.disabled=false;feedback.textContent='提交失败，点此重试';}};
 $('#status').append(retry,feedback);
}
function markCurrent(){
 const key=current ? current.source+':'+current.songmid : '';
 for(const row of document.querySelectorAll('#results .song')){
  const active=row.dataset.track===key;
  row.classList.toggle('sounding',active && !audio.paused);
  if(active)row.setAttribute('aria-current','true');else row.removeAttribute('aria-current');
 }
}
audio.addEventListener('playing',()=>{
 if(sourceOwner && sourceOwner===playOwner){
  reportStartup?.('playing');
  if(!autoFailures)autoFailures=new Set();
 }
 markCurrent();
});
audio.addEventListener('pause',markCurrent);

try{queue.setMode(localStorage.getItem('pig-playback-mode')||'sequence');}catch{}
const status=message=>{$('#status').textContent=message;};
function authUI(){$('#login-open').textContent=session?'○　'+session.username:'○　登录音乐账号';}
function headers(){return !unified&&session?{'x-user-name':session.username,'x-user-token':session.token}:{};}
// Parse only complete character references. Provider strings are always rendered as text.
const entityToken = /&(?:#(?:[0-9]+|x[0-9a-f]+)|[a-z][a-z0-9]*);/gi;
const entityParser = document.createElement('template');
function catalogText(value) {
 if (typeof value !== 'string' || !value.includes('&')) return value;
 for (let layer=0; layer<3; layer++) {
  const decoded = value.replace(entityToken, token=>{
   entityParser.innerHTML = '<i title="' + token + '"></i>';
   return entityParser.content.firstChild.getAttribute('title');
  });
  if (decoded === value || !decoded.includes('&')) return decoded;
  value = decoded;
 }
 return value;
}
function decodeCatalogRow(row) {
 for (const field of ['name','author','singer','albumName']) {
  if (typeof row[field] === 'string') row[field] = catalogText(row[field]);
 }
 if (row.meta) decodeCatalogRow(row.meta);
 if (Array.isArray(row.candidates)) row.candidates.forEach(decodeCatalogRow);
 return row;
}
async function api(path,body,timeout=18000){
 const attempts=body?1:2;
 for(let attempt=0;attempt<attempts;attempt++){
  let r,data;
  try{r=await fetch(apiBase+path,{headers:{...headers(),...(body?{'Content-Type':'application/json'}:{})},method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(timeout)});data=await r.json();}
  catch(e){if(attempt+1<attempts)continue;throw new Error('连接暂时没有响应，请稍后重试');}
  if([502,503,504].includes(r.status)&&attempt+1<attempts)continue;
  if(!r.ok||data.error)throw Object.assign(new Error(data.error||data.message||'暂时无法获取，请稍后重试'),{status:r.status});
  if (!body && /^(?:music\/(?:search|songList|leaderboard)|pig\/library)(?:[/?]|$)/.test(path)) {
   const rows = Array.isArray(data) ? data : data.list || data.lists;
   if (Array.isArray(rows)) rows.forEach(decodeCatalogRow);
  }
  return data;
 }
}
function el(tag,text,className){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(className)x.className=className;return x;}
function safeImage(value){return coverUrl(value)||'/pig-music/logo.svg';}
function image(url){const img=el('img');img.src=safeImage(url);img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';img.onerror=()=>{img.onerror=null;img.src='/pig-music/logo.svg';};return img;}
let pendingAccess = null;
async function confirmMusicAccess(playbackRejected) {
 const read = async path => {
  const response = await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(10000)});
  return {response, data:await response.json()};
 };
 const accept = profile => {
  musicDenied=!profile.active;
  session=profile.active ? {username:profile.displayName,token:'sso'} : null;
  authUI();
  if(musicDenied)status('音乐权限未开通或已到期，请查看账号与权限。');
  return Boolean(session);
 };
 if(!playbackRejected){
  const probe=await read(apiBase+'pig/session');
  if(probe.response.ok)return accept(probe.data);
  if(probe.response.status!==401)throw Error('音乐服务暂时没有响应，请重试。');
 }
 const account = await read('/sso/account');
 if(!account.response.ok && account.response.status!==401)throw Error('暂时无法验证账号，请重试。');
 if(account.response.ok && !account.data.rights?.ting?.active){accept({active:false});return false;}
 const expired=!account.response.ok;
 $('#music-password-label').hidden=expired;$('#music-confirm').hidden=expired;$('#music-signin').hidden=!expired;
 $('#music-confirm-title').textContent=expired?'重新登录':'验证音乐账号';
 $('#music-confirm-note').textContent=expired?'账号登录已过期，请重新登录。':'请确认「'+account.data.displayName+'」的密码，验证后继续当前操作。';
 const password=$('#password'),submit=$('#music-confirm'),form=$('#login-form');
 password.value='';password.disabled=expired;submit.disabled=false;$('#login-status').textContent='';
 return new Promise(resolve=>{
  let accepted=false;
  const controller=new AbortController();
  form.onsubmit=async event=>{
   event.preventDefault();if(submit.disabled||expired)return;
   submit.disabled=true;$('#login-status').textContent='正在验证…';
   try{
    const result=await fetch('/member-api/member/music-session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:password.value}),signal:controller.signal});
    const data=await result.json();
    if(!result.ok)throw Error(data.error||'验证失败，请重试。');
    const fresh=await read(apiBase+'pig/session');
    if(controller.signal.aborted)return;
    if(!fresh.response.ok)throw Error('暂时无法确认音乐账号，请重试。');
    accepted=accept(fresh.data);login.close();
   }catch(error){if(!controller.signal.aborted)$('#login-status').textContent=error.message;}
   finally{if(!controller.signal.aborted)submit.disabled=false;}
  };
  login.addEventListener('close',()=>{controller.abort();password.value='';form.onsubmit=null;resolve(accepted);},{once:true});
  login.showModal();if(!expired)password.focus();
 });
}
async function ensureMusicAccess(playbackRejected=false){
 if(checkingAccount)await initialLibrary;
 if(session)return true;
 if(!pendingAccess)pendingAccess=confirmMusicAccess(playbackRejected).catch(error=>{status(error.message);return false;}).finally(()=>{pendingAccess=null;});
 return pendingAccess;
}
function render(list){
 if(activeLibrary){
  const alternatives=new Map(mergeSongs(list).map(s=>[songKey(s),s.candidates]));
  songs=list.map(s=>({...s,candidates:[s,...(s.singer?alternatives.get(songKey(s))||[]:[]).filter(c=>c.id!==s.id)]}));
 }else songs=mergeSongs(list);
 const box=$('#results');box.replaceChildren();
 $('#play-all').hidden=!songs.length;$('#save-list').hidden=!songs.length||Boolean(activeLibrary);
 $('#results-count').hidden=!songs.length;$('#results-count').textContent='共 '+songs.length+' 首歌曲';
 songs.forEach((song,i)=>{
  const row=el('div',undefined,'song'),play=el('button',undefined,'song-main');
  row.dataset.track=song.source+':'+song.songmid;
  play.setAttribute('aria-label','播放 '+song.name);play.onclick=()=>startList(song);
  const art=el('span',undefined,'track-art');art.append(image(song.img),el('i',undefined,'sound-bars'));
  row.append(el('span',String(i+1).padStart(2,'0'),'number'),play);play.append(art);
  const info=el('div',undefined,'info');
  info.append(el('b',song.name),el('small',[song.singer,song.albumName].filter(Boolean).join(' · ')));play.append(info);
  const actions=el('div',undefined,'song-actions'),add=el('button','＋ 歌单','add-song');
  add.setAttribute('aria-label','加入歌单：'+song.name);add.onclick=()=>openPicker(song);actions.append(add);
  if(activeLibrary && song.libraryEntryId!=null){
   const more=moreButton();bindMenu(more,activeLibrary,song);actions.append(more);
  }
  row.append(actions);box.append(row);
 });
 markCurrent();
}
function resultsTitle(title){$('#results-heading').textContent=title;$('#results-heading').hidden=false;}
function section(title,kicker='YOUR MUSIC, YOUR CHOICE'){$('#play-all').disabled=false;if(listMenu.open)listMenu.close();$('main').classList.remove('collection-detail');detailMore.hidden=true;$('#boards').classList.remove('chart-browser','owned-playlists');$('#results-heading').hidden=true;$('#results').setAttribute('aria-busy','false');$('#section-title').textContent=title;$('#section-kicker').textContent=kicker;for(const id of ['moods','boards','more','playlist-grid','shuffle-playlists'])$('#'+id).hidden=true;$('#back-home').hidden=false;activeList=null;activeLibrary=null;activeCollection=null;}
function setNav(view){$('#new-playlist').hidden=view!=='favorites';document.querySelectorAll('.music-nav button').forEach(b=>{const active=b.dataset.view===view;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});}
function home(){leavePlaylistRoute();requestOwner++;section('此刻，适合这一种','MADE FOR YOUR MOOD');$('#moods').hidden=false;$('#back-home').hidden=true;render([]);status('');setNav('home');}
async function across(path){const results=await Promise.allSettled(SOURCES.map(async source=>{const data=await api('music/'+path(source),undefined,11000);return {...data,list:(Array.isArray(data)?data:data.list||[]).map(s=>({...s,source}))};}));return results.filter(r=>r.status==='fulfilled').map(r=>r.value);}
async function search(append=false){leavePlaylistRoute();const word=$('#query').value.trim();if(!word)return;const owner=++requestOwner;if(!append){page=1;searchWord=word;render([]);}section('「'+searchWord+'」'+(searchKind==='song'?'的声音':'的歌单'));status('正在寻找'+(searchKind==='song'?'歌曲':'歌单')+'…');try{const batches=await across(source=>searchKind==='song'?'search?'+new URLSearchParams({name:searchWord,source,type:'song',page:String(page),limit:'30'}):'songList/search?'+new URLSearchParams({source,text:searchWord,page:String(page)}));if(owner!==requestOwner)return;if(!batches.length)throw new Error('搜索暂时没有响应，请稍后重试');const list=batches.flatMap(b=>b.list);if(searchKind==='song'){render(append?[...songs,...list]:list);status(songs.length?'找到 '+songs.length+' 首歌曲 · 点播放就能听':'暂时没有结果，试试其他关键词。');}else{render([]);renderPlaylists(mergePlaylists(list));status(list.length?'点开歌单，发现喜欢的歌。':'暂时没有这个主题的歌单。');}$('#more').hidden=searchKind!=='song'||!batches.some(b=>b.hasMore||b.allPage>page||b.list.length>=30);setNav('home');}catch(e){if(owner===requestOwner)status(e.message);}}
let playPlan=[], playAttempt=0, resolvingOwner=0, sourceOwner=0;
let upcoming=null, autoFailures=null;
function planFor(song){
 const candidates=song.candidates?.length?song.candidates:[song];
 const sources=new Set();
 return candidates.filter(candidate=>{
  const key=plainSong(candidate).id;
  if(sources.has(key))return false;
  sources.add(key);return true;
 }).slice(0,3);
}

async function resolveAudio(song,timeout) {
 const data=await api('music/url',{songInfo:plainSong(song),quality:'320k',enableAutoSwitchApiSource:true,excludeApiSources:[]},timeout);
 const target=new URL(data.url);
 if(target.protocol!=='https:' || target.origin===location.origin || false)throw Error('无可用线路');
 return {url:target.href,type:data.type||'320k'};
}

// Prepare just the next URL towards the end of the song. Media stays on its original CDN.
function prepareNext(){
 if(!session || audio.paused || sourceOwner!==playOwner || !Number.isFinite(audio.duration) || audio.duration-audio.currentTime>15)return;
 const song=queue.peekNext();
 if(!song || (upcoming?.song===song && Date.now()-upcoming.at<60000))return;
 const entry={song,at:Date.now()};
 upcoming=entry;
 entry.pending=resolveAudio(planFor(song)[0],12000)
  .then(data=>(entry.data=data),error=>({error}));
}
audio.addEventListener('timeupdate',prepareNext);

function failedTrack(owner) {
 if(owner!==playOwner)return;
 if(autoFailures){
  reportStartup?.('failed');
  autoFailures.add(queue.index);
  const next=autoFailures.size<8 ? queue.nextUntried(autoFailures) : null;
  if(next){void playSong(next,autoFailures);return;}
 }
 sourceOwner=0;
 if(audio.hasAttribute('src')){audio.removeAttribute('src');audio.load();}
 showPlaybackFailure();
}

async function nextAudio(owner,prepared) {
 if(resolvingOwner===owner)return;
 resolvingOwner=owner;
 let checkedAccess=false;
 const deadline=Date.now()+40000;
 try {
  while(owner===playOwner && playAttempt<playPlan.length && Date.now()<deadline){
   const candidate=playPlan[playAttempt++];
   let startTimer;
   try{
    let data;
    if(prepared){
     data=prepared.data || await prepared.pending;
     prepared=null;
     if(data.error)throw data.error;
    }else{
     data=await resolveAudio(candidate,Math.min(28000,Math.max(1,deadline-Date.now())));
    }
    if(owner!==playOwner)return;
    sourceOwner=owner;
    audio.src=data.url;
    const stalled=new Promise((_,reject)=>{startTimer=setTimeout(()=>reject(Error('音源启动超时')),Math.min(12000,Math.max(1,deadline-Date.now())));});
    await Promise.race([audio.play(),stalled]);
    if(owner!==playOwner)return;
    status('正在播放 · '+data.type.replace('k',' kbps'));
    return;
   }catch(e){
    if(owner!==playOwner)return;
    if(e.status===401){
     if(checkedAccess){reportStartup?.('failed');status('音乐认证暂时不可用，请重试。');return;}
     checkedAccess=true;session=null;authUI();
     if(!await ensureMusicAccess(true)||owner!==playOwner)return;
     playAttempt--;continue;
    }
    if(e.status===403 || e.status===429 || navigator.onLine===false){reportStartup?.('failed');status(e.message);return;}
    if(e.name==='NotAllowedError'){status('点下方播放按钮，继续听歌。');return;}
    if(e.name==='AbortError' && !audio.error)return;
    if(sourceOwner===owner){sourceOwner=0;audio.pause();}
   }finally{clearTimeout(startTimer);}
  }
  failedTrack(owner);
 }finally{if(resolvingOwner===owner)resolvingOwner=0;}
}
async function startList(song=songs[0]){const owner=requestOwner;if(!song||!await ensureMusicAccess()||owner!==requestOwner)return;queueCollection=activeCollection?.qualityKey||'';queue.replace(songs,song);if(activeLibrary)queue.select(songs.indexOf(song));void playSong(song);}
async function loadCollectionPage(){
 const collection=activeCollection;
 if(!collection?.hasMore)return;
 if(collection.loading)return collection.loading;
 const owner=requestOwner,next=collection.page+1;
 collection.loading=(async()=>{
  const data=await api(collection.path+'&page='+next);
  if(owner!==requestOwner||collection!==activeCollection)return;
  const before=songs.length;
  render([...songs,...(data.list||[]).map(s=>({...s,source:collection.source}))]);
  collection.page=next;
  collection.hasMore=songs.length>before && Boolean(data.hasMore||Number(data.allPage)>next);
  $('#more').hidden=!collection.hasMore;
 })();
 try{await collection.loading;}finally{collection.loading=null;}
}
async function completeCurrentList(owner=requestOwner){
 while(activeLibrary?.hasMore&&owner===requestOwner)await loadLibrarySongs(true);
 while(activeCollection?.hasMore&&owner===requestOwner){
  if(activeCollection.page>=50)throw Error('歌单较大，请分批保存');
  await loadCollectionPage();
 }
 return owner===requestOwner;
}
async function playAll() {
 const owner=requestOwner,button=$('#play-all');
 try {
  button.disabled=true;
  if(await ensureMusicAccess() && owner===requestOwner && await completeCurrentList(owner))await startList();
 } catch(e) {if(owner===requestOwner)status(e.message);}
 finally {if(owner===requestOwner)button.disabled=false;}
}
$('#play-all').onclick=playAll;
$('#save-list').onclick=async()=>{if(!session && !await ensureMusicAccess())return;const owner=requestOwner;$('#save-list').disabled=true;try{if(await completeCurrentList(owner))await openPicker(null,[...songs]);}catch(e){status(e.message);}finally{$('#save-list').disabled=false;}};
function renderQueue(){const {list,index,mode}=queue.snapshot();$('#queue-count').textContent='共 '+list.length+' 首 · '+(mode==='shuffle'?'随机播放':'顺序播放');document.querySelectorAll('[data-play-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.playMode===mode)));const box=$('#queue-songs');box.replaceChildren();list.forEach((song,i)=>{const button=el('button',undefined,'queue-song');button.setAttribute('aria-current',String(i===index));button.append(el('span',i===index?'♪':String(i+1),'queue-number'));const info=el('span',undefined,'queue-info');info.append(el('b',song.name),el('small',song.singer||''));button.append(info);button.setAttribute('aria-label','播放 '+song.name);button.onclick=()=>{const chosen=queue.select(i);if(chosen)void playSong(chosen);};box.append(button);});}
document.querySelectorAll('[data-play-mode]').forEach(b=>b.onclick=()=>{queue.setMode(b.dataset.playMode);try{localStorage.setItem('pig-playback-mode',b.dataset.playMode);}catch{}renderQueue();});
renderQueue();
$('#detail-queue').onclick=()=>{renderQueue();$('#play-queue').showModal();requestAnimationFrame(()=>$('#queue-songs [aria-current=true]')?.scrollIntoView({block:'center'}));};
$('#queue-close').onclick=()=>$('#play-queue').close();
async function playSong(song,failures=null){
 if(!session && !await ensureMusicAccess())return;
 const owner=++playOwner;
 const prepared=upcoming?.song===song && Date.now()-upcoming.at<60000 ? upcoming : null;
 upcoming=null;autoFailures=failures;sourceOwner=0;
 reportStartup?.('superseded');
 reportStartup=startAttempt('music',queueCollection);
 if(!audio.paused)audio.pause();
 current=song;document.body.dataset.hasTrack='1';
 if($('#play-queue').open)renderQueue();
 detail.update(song);systemPlayer.update(song);
 $('#open-song-detail').disabled=false;$('#song-name').textContent=song.name;$('#song-artist').textContent=song.singer;
 $('#cover').src=safeImage(song.img);$('#add-current').disabled=false;$('#download-current').disabled=false;
 status('正在打开 '+song.name+'…');
 playPlan=planFor(song);playAttempt=0;
 await nextAudio(owner,prepared);
}
function pauseMain(){
 const wasCurrent=sourceOwner===playOwner;
 ++playOwner;upcoming=null;autoFailures=null;
 sourceOwner=wasCurrent?playOwner:0;
 audio.pause();
}
const localLibrary=createLocalLibrary({document,pauseMain});
const downloads=createSongDownloader({document,api,onSaved:(song,blob)=>localLibrary.remember(song,blob),onExternal:song=>localLibrary.external(song)});
$('#local-files-open').onclick=()=>localLibrary.open();$('#download-manage').onclick=()=>{document.getElementById('download-song').close();localLibrary.open();};
$('#download-current').onclick=async()=>{if(current && await ensureMusicAccess())downloads.open(current);};
$('#detail-download').onclick=async()=>{if(current && await ensureMusicAccess())downloads.open(current);};
const detail=createSongDetail({document,audio,api,safeImage,onAdd:openPicker,onNext:()=>stepSong(1),onPrevious:()=>stepSong(-1)});
const systemPlayer=createMusicMediaSession({audio,onNext:()=>stepSong(1),onPrevious:()=>stepSong(-1),image:value=>new URL(safeImage(value),location.href).href});
function stepSong(direction){const song=queue.step(direction);if(song)void playSong(song);}
function advanceEnded(){
 if(!audio.ended || sourceOwner!==playOwner || !current || !session)return;
 const song=queue.step(1);
 if(song)void playSong(song,new Set());
}
audio.addEventListener('ended',advanceEnded);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)advanceEnded();});
window.addEventListener('pageshow',advanceEnded);
$('#open-song-detail').onclick=()=>detail.open();
$('#cover').onerror=()=>{$('#cover').src='/pig-music/logo.svg';};
audio.onerror=()=>{
 if(!audio.error || !current || sourceOwner!==playOwner || resolvingOwner===playOwner)return;
 if(playAttempt<playPlan.length){status('正在切换可播放线路…');void nextAudio(playOwner);}
 else failedTrack(playOwner);
};
async function charts(saved=null){
 if(!saved)leavePlaylistRoute();
 const owner=++requestOwner;
 setNav('charts');section('音乐榜单','');render([]);status('正在加载榜单…');
 try{
  let boards=saved?.boards;
  if(!boards){
   const batches=await across(source=>'leaderboard/boards?source='+source);
   if(owner!==requestOwner)return;
   const names=new Set(),themes={'华语':'coral','全球':'blue','曲风':'amber','场景':'slate'};
   boards=[];let featured=0;
   for(const row of batches.flatMap(b=>b.list)){
    const name=(row.name||'').replace(/^(网易云音乐|网易云|QQ音乐|QQ 音乐|酷我音乐|酷狗音乐|咪咕音乐)/,'').trim();
    if(!name||names.has(name))continue;
    names.add(name);
    const category=chartCategory(name),tone=themes[category]||['red','blue','amber','slate','coral'][featured++%5];
    boards.push({source:row.source,bangid:row.bangid,name,category,tone});
   }
  }
  const box=$('#boards'),tabs=el('div',undefined,'chart-tabs'),grid=el('div',undefined,'chart-grid'),more=el('button','查看更多榜单','chart-more');
  let category=saved?.category||(boards.some(b=>b.category==='精选')?'精选':'全部'),limit=saved?.limit||8;
  box.replaceChildren(tabs,grid,more);box.hidden=false;box.classList.add('chart-browser');
  tabs.setAttribute('aria-label','排行榜分类');
  const draw=()=>{
   const filtered=category==='全部'?boards:boards.filter(b=>b.category===category);
   grid.replaceChildren();
   for(const board of filtered.slice(0,limit)){
    const button=el('button',undefined,'chart-card');
    button.dataset.label=board.name;button.dataset.tone=board.tone;
    button.append(el('span',board.category+'榜单','chart-type'),el('b',board.name),el('small','查看歌曲 ↗'));
    button.onclick=()=>{
     musicRoute({kind:'charts',boards,category,limit,selected:board.name,scrollY:window.scrollY},'replaceState');
     musicRoute({kind:'detail',chart:true,item:board},'pushState',location.pathname+location.search+'#chart='+encodeURIComponent(board.source+':'+board.bangid));
     void openChart(board);
    };
    grid.append(button);
   }
   more.hidden=filtered.length<=limit;
   for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.textContent===category));
  };
  for(const label of ['精选','华语','全球','曲风','场景','全部']){
   if(label!=='全部'&&!boards.some(b=>b.category===label))continue;
   const tab=el('button',label);
   tab.onclick=()=>{category=label;limit=8;draw();};tabs.append(tab);
  }
  more.onclick=()=>{limit+=8;draw();};
  draw();status(boards.length?'':'榜单暂时没有更新。');
  if(saved)restorePosition(saved,'[data-label]','label',owner);
 }catch(e){if(owner===requestOwner)status(e.message);}
}
function openChart(board){
 setNav('charts');
 return openRemoteCollection(board,'music/leaderboard/list?'+new URLSearchParams({source:board.source,bangid:board.bangid}),'榜单');
}
function shuffled(values){const a=[...values];for(let i=a.length-1;i>0;i--){const n=new Uint32Array(1);crypto.getRandomValues(n);const j=n[0]%(i+1);[a[i],a[j]]=[a[j],a[i]];}if(a.length>1&&a[0].id===lastDeck)a.push(a.shift());lastDeck=a[0]?.id;return a;}
let visibleDeck = [];
const artworkCache = new Map();
let artworkQueue = Promise.resolve();

function playlistCardData(list) {
 const {source, id, name, author, total} = list;
 const images = [list.img, list.picUrl, list.coverImgUrl, list.coverUrl, list.pic].map(coverUrl);
 return {source, id, name, author, total, img:images.find(Boolean) || ''};
}

function playlistArtwork(list) {
 const img = el('img');
 img.alt = '';
 img.loading = 'lazy';
 img.referrerPolicy = 'no-referrer';
 const key = list.source + ':' + list.id;
 let alternatives = [], checked = false;
 async function next() {
  if (!img.isConnected) return;
  if (!checked) {
   checked = true;
   let pending = artworkCache.get(key);
   if (!pending) {
    pending = artworkQueue.then(async () => {
     if (!img.isConnected || img.closest('[hidden]')) return [];
     const data = await api('music/songList/detail?' + new URLSearchParams({source:list.source,id:String(list.id),page:'1'}));
     const info = data.info || data.listInfo || {};
     return [...new Set([info.img, info.picUrl, data.img, ...(data.list || []).slice(0,3).map(song=>normalizeSong(song,list.source).img)].map(coverUrl).filter(url=>url && url!==list.img))];
    }).catch(()=>[]);
    artworkQueue = pending;
    artworkCache.set(key,pending);
    if (artworkCache.size > 64) artworkCache.delete(artworkCache.keys().next().value);
    pending.then(urls=>{if (!urls.length && artworkCache.get(key)===pending) artworkCache.delete(key);});
   }
   alternatives = [...await pending];
  }
  if (!img.isConnected) return;
  const url = alternatives.shift();
  if (!url) img.onerror = null;
  img.src = url || '/pig-music/logo.svg';
 }
 img.onerror = next;
 if (list.img) img.src = list.img;
 else {
  // Defer a detail lookup until an empty card actually comes into view.
  const observer = new IntersectionObserver(entries=>{
   if (entries.some(entry=>entry.isIntersecting)) {observer.disconnect();void next();}
  });
  observer.observe(img);
  img._stopCoverObserver = ()=>observer.disconnect();
 }
 return img;
}

function renderPlaylists(lists) {
 visibleDeck = lists.map(playlistCardData);
 const grid = $('#playlist-grid');
 grid.querySelectorAll('img').forEach(img=>img._stopCoverObserver?.());
 grid.replaceChildren();
 grid.hidden = false;
 for (const list of visibleDeck) {
  const card = el('button',undefined,'playlist-card');
  card.dataset.playlistId = list.source + ':' + list.id;
  card.append(playlistArtwork(list),el('b',list.name||'歌单'),el('small',[list.author,list.total?list.total+' 首':''].filter(Boolean).join(' · ')));
  card.onclick = ()=>enterPlaylist({...list,img:coverUrl(card.querySelector('img')?.getAttribute('src'))||list.img});
  grid.append(card);
 }
}

function playlistFilters() {
 const filters = $('#boards');
 filters.replaceChildren();
 filters.hidden = false;
 for (const tag of ['全部','华语','民谣','爵士','摇滚','轻音乐','电子','运动','睡前']) {
  const button = el('button',tag);
  button.onclick = ()=>playlists(tag==='全部'?'':tag);
  filters.append(button);
 }
}

function musicRoute(view, method, href=location.href) {
 if(method==='replaceState' && ['library','deck','charts'].includes(view?.kind)) parentCollectionView=view;
 const state = {...history.state};
 if (view) state.pigPlaylist = view;
 else delete state.pigPlaylist;
 history[method](state,'',href);
}

function enterPlaylist(list, owned=false) {
 const state = {
  kind:owned?'library':'deck', rows:owned?[]:visibleDeck, theme:playlistTheme, playlistPage,
  query:$('#query').value, searchKind, page, more:!$('#more').hidden, shuffle:!$('#shuffle-playlists').hidden,
  title:$('#section-title').textContent, kicker:$('#section-kicker').textContent,
  status:$('#status').textContent, filters:!$('#boards').hidden, scrollY:window.scrollY,
  selected:owned?String(list.id):list.source+':'+list.id,
  nav:document.querySelector('.music-nav .active')?.dataset.view || 'playlists'
 };
 musicRoute(state,'replaceState');
 const item = owned?{id:list.id,name:list.name}:list;
 const base = location.pathname + location.search;
 musicRoute({kind:'detail',owned,item},'pushState',base+'#playlist='+encodeURIComponent(state.selected));
 return owned ? openOwned(item) : openPlaylist(item);
}

function leavePlaylistRoute() {
 if (!history.state?.pigPlaylist) return;
 const href = /^#(?:playlist|chart)=/.test(location.hash) ? location.pathname+location.search : location.href;
 musicRoute(null,'replaceState',href);
}

async function showMusicRoute(view,summary) {
 if (!view) return false;
 if (view.kind==='detail') {
  if(view.chart) await openChart(view.item);
  else if (view.owned) await openOwned(view.item);
  else await openPlaylist(decodeCatalogRow({...view.item}));
  return true;
 }
 if(view.kind==='charts'){await charts(view);return true;}
 if (view.kind!=='deck' && view.kind!=='library') return false;
 $('#query').value = view.query;
 $('#search-kind').value = searchKind = view.searchKind;
 $('#query').placeholder = searchKind==='song'?'搜索歌曲或歌手':'搜索歌单';
 if (view.kind==='library') await favorites(null,false,true,summary);
 else {
  ++requestOwner;
  playlistTheme=view.theme;playlistPage=view.playlistPage;page=view.page;searchWord=view.query;
  section(view.title,view.kicker);setNav(view.nav);render([]);
  if (view.filters) playlistFilters();
  renderPlaylists(view.rows.map(row=>decodeCatalogRow({...row})));
  $('#more').hidden=!view.more;
  $('#shuffle-playlists').hidden=!view.shuffle;
  status(view.status);
 }
 const owned=view.kind==='library';
 restorePosition(view,owned?'[data-list]':'[data-playlist-id]',owned?'list':'playlistId',requestOwner);
 return true;
}

function restorePosition(view,selector,key,owner){
 requestAnimationFrame(()=>{
  if(owner!==requestOwner)return;
  const card=[...document.querySelectorAll(selector)].find(node=>node.dataset[key]===view.selected);
  card?.focus({preventScroll:true});
  window.scrollTo({top:view.scrollY||0,behavior:'instant'});
 });
}

window.addEventListener('popstate', event=>{
 if (location.pathname.replace(/\/$/,'') !== '/listen') return;
 if (event.state?.pigPlaylist) void showMusicRoute(event.state.pigPlaylist);
});

function detailScreen(name,group){
 const owner=++requestOwner;
 section(name,'');render([]);
 $('main').classList.add('collection-detail');
 const back=el('button','‹ 返回'+group,'owned-back');
 back.onclick=()=>{
  if(history.state?.pigPlaylist?.kind==='detail'){history.back();return;}
  if(parentCollectionView){
   musicRoute(parentCollectionView,'replaceState',location.pathname+location.search);
   void showMusicRoute(parentCollectionView);
  } else if(group==='榜单') void charts();
  else if(group==='我的歌单') void favorites();
  else void playlists();
 };
 const controls=$('#boards');
 controls.replaceChildren(back);controls.hidden=false;
 resultsTitle(name);
 $('#results').setAttribute('aria-busy','true');
 status('正在读取歌曲…');
 window.scrollTo({top:0,behavior:'instant'});
 $('#results-heading').focus({preventScroll:true});
 return owner;
}

function detailError(error,retry){
 status(error.message+' ');
 const button=el('button','重新加载','detail-retry');
 button.onclick=retry;$('#status').append(button);
}

function openPlaylist(list){
 return openRemoteCollection(list,'music/songList/detail?'+new URLSearchParams({source:list.source,id:String(list.id)}),'歌单');
}

async function openRemoteCollection(item,path,group){
 const owner=detailScreen(item.name||group,group);
 try{
  const data=await api(path+'&page=1');
  if(owner!==requestOwner)return;
  const info=data.info||data.listInfo||{};
  activeCollection={qualityKey:group==='歌单'?item.source+':'+item.id:'',source:item.source,cover:coverUrl(item.img)||coverUrl(info.img)||coverUrl(info.picUrl)||coverUrl(data.img),page:1,path,hasMore:Boolean(data.hasMore||Number(data.allPage)>1)};
  render((data.list||[]).map(song=>({...song,source:item.source})));
  $('#more').hidden=!activeCollection.hasMore;
  status(songs.length?(item.author||''):'暂无歌曲');
 }catch(e){if(owner===requestOwner)detailError(e,()=>openRemoteCollection(item,path,group));}
 finally{if(owner===requestOwner)$('#results').setAttribute('aria-busy','false');}
}

async function playlists(theme='',reshuffle=false){leavePlaylistRoute();const owner=++requestOwner;playlistTheme=typeof theme==='string'?theme:'';playlistPage=reshuffle?playlistPage%3+1:1;setNav('playlists');section(playlistTheme?playlistTheme+' · 随机歌单':'总有一张，懂你的心情','PLAYLISTS FOR EVERY MOMENT');render([]);status('正在发现歌单…');playlistFilters();try{const batches=await across(source=>playlistTheme?'songList/search?'+new URLSearchParams({source,text:playlistTheme,page:String(playlistPage)}):'songList/list?'+new URLSearchParams({source,tagId:'',sortId:'hot',page:String(playlistPage)}));if(owner!==requestOwner)return;const lists=mergePlaylists(batches.flatMap(b=>b.list));const deck=shuffled(lists).slice(0,160);
 const display=rows=>renderPlaylists(rows.slice(0,16));display(deck);
 void preferPlayable('music',deck,l=>l.source+':'+l.id).then(rows=>{if(owner===requestOwner && rows.slice(0,16).some((v,i)=>v!==deck[i]))display(rows);}).catch(()=>{});$('#shuffle-playlists').hidden=!lists.length;status(lists.length?'每次打开都会换一批推荐，点歌单查看歌曲。':'暂时没有这个主题的歌单，可以换个分类。');}catch(e){if(owner===requestOwner)status(e.message);}}
function ownedLists(data){return [{id:'default',name:'默认歌单',list:data.defaultList||[]},{id:'love',name:'我的收藏',list:data.loveList||[]},...(data.userList||[])];}
function renderLibrary(target,total){
 target.total=total;target.hasMore=target.entries.length<total;
 render(target.entries);
 $('#results-count').hidden=false;
 $('#results-count').textContent='共 '+total+' 首歌曲'+(target.hasMore?' · 已加载 '+songs.length+' 首':'');
 $('#more').hidden=!target.hasMore;
 status(total?'':'歌单还是空的。找到喜欢的歌，点歌曲旁的「＋ 歌单」就能添加。');
}
async function loadLibrarySongs(append=false){
 const target=activeLibrary;
 if(!target)return;
 if(target.loading)return target.loading;
 const owner=requestOwner,offset=append?target.entries.length:0;
 target.loading=(async()=>{
  const data=await api('pig/library/items?'+new URLSearchParams({id:target.id,offset:String(offset),limit:'100'}));
  if(owner!==requestOwner||activeLibrary!==target)return;
  if(!append)target.pinRank=data.pinRank||0;
  target.entries=append?[...target.entries,...data.list]:data.list;
  renderLibrary(target,data.total);
 })();
 try{await target.loading;}finally{target.loading=null;}
}
const listMenu=el('dialog',undefined,'playlist-menu');
listMenu.id='owned-playlist-menu';
const playOption=el('button','播放全部'),pinOption=el('button'),deleteOption=el('button','删除歌单','menu-delete');
listMenu.append(playOption,pinOption,deleteOption);
$('#playlist-picker').after(listMenu);
let menuTarget=null;
function moreButton(){
 const button=el('button','⋯','owned-more');
 button.type='button';
 button.setAttribute('aria-haspopup','dialog');
 button.setAttribute('aria-controls',listMenu.id);
 button.setAttribute('aria-expanded','false');
 return button;
}
function positionMenu(){
 if(!listMenu.open || !menuTarget)return;
 const box=menuTarget.button.getBoundingClientRect(),gap=4;
 const x=Math.max(8,Math.min(box.right-listMenu.offsetWidth,window.innerWidth-listMenu.offsetWidth-8));
 const y=box.bottom+gap+listMenu.offsetHeight<=window.innerHeight-8 ? box.bottom+gap : Math.max(8,box.top-gap-listMenu.offsetHeight);
 listMenu.style.left=x+'px';listMenu.style.top=y+'px';
}
function bindMenu(button,list,song=null){
 button.setAttribute('aria-label','「'+(song?.name||list.name)+'」的更多操作');
 button.onclick=()=>{
  if(listMenu.open)return;
  menuTarget={button,list,song,owner:requestOwner};
  playOption.hidden=pinOption.hidden=Boolean(song);
  deleteOption.textContent=song?'从歌单移除':'删除歌单';
  listMenu.setAttribute('aria-label',(song?.name||list.name)+'的操作');
  pinOption.textContent=list.pinRank?'取消置顶':'置顶歌单';
  playOption.disabled=Number(list.total)===0;
  button.setAttribute('aria-expanded','true');
  listMenu.showModal();positionMenu();
  (song?deleteOption:playOption.disabled?pinOption:playOption).focus({preventScroll:true});
 };
}
listMenu.addEventListener('click',event=>{
 if(event.target!==listMenu)return;
 const rect=listMenu.getBoundingClientRect();
 if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)listMenu.close();
});
listMenu.addEventListener('close',()=>{
 if(listMenu.open)return;
 menuTarget?.button.setAttribute('aria-expanded','false');
 menuTarget=null;
});
window.addEventListener('resize',positionMenu);
playOption.onclick=async()=>{
 const {list,owner}=menuTarget;
 listMenu.close();
 if(owner!==requestOwner)return;
 if(activeLibrary?.id===list.id)await playAll();
 else {
  const opened=await enterPlaylist(list,true);
  if(opened===requestOwner)await playAll();
 }
};
pinOption.onclick=async()=>{
 const {list,button,owner}=menuTarget;
 const pinned=!list.pinRank;
 if(pinOption.disabled)return;
 pinOption.disabled=true;
 try{
  const {pinRank}=await api('pig/playlists/pin',{id:list.id,pinned});
  if(owner!==requestOwner)return;
  list.pinRank=pinRank;
  const row=button.closest('.owned-row');
  if(row){
   const box=row.parentElement;
   row.dataset.pinRank=String(pinRank);
   row.querySelector('.owned-list small').textContent=ownedCount(list);
   const before=[...box.querySelectorAll('.owned-row')].find(other=>{
    const rank=Number(other.dataset.pinRank);
    return other!==row && (rank<pinRank || (rank===pinRank && Number(other.dataset.position)>Number(row.dataset.position)));
   });
   box.insertBefore(row,before||box.querySelector('.library-refresh'));
  }
  if(menuTarget?.button===button && listMenu.open){listMenu.close();button.focus({preventScroll:true});}
  status(pinned?'已置顶「'+list.name+'」':'已取消置顶「'+list.name+'」');
 }catch(e){if(owner===requestOwner){listMenu.close();status(e.message);}}
 finally{pinOption.disabled=false;}
};
deleteOption.onclick=()=>{
 const {list,song}=menuTarget;listMenu.close();askDelete(list,song);
};
function ownedCount(list){return (list.pinRank?'已置顶 · ':'')+list.total+' 首歌曲';}
const detailMore=moreButton();
detailMore.hidden=true;
$('#song-results .list-actions').append(detailMore);
// React can queue a composed click at the document while the shell hydrates.
// Deliver the click within the already-mounted music controls during that interval.
if(!globalThis.document.documentElement.hasAttribute('data-pig-navigation-ready')){
 const root=listMenu.getRootNode();
 const earlyPlaylistClick=event=>{
  const target=event.composedPath()[0];
  if(event.defaultPrevented || event.button!==0 || !(target instanceof Element) || target.getRootNode()!==root)return;
  if(!target.closest('.song button,.owned-row button,.list-actions button,.playlist-menu,.delete-dialog button,.owned-back,.music-nav [data-view=favorites]'))return;
  event.stopImmediatePropagation();
  event.preventDefault();
  target.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,composed:false,
   clientX:event.clientX,clientY:event.clientY,detail:event.detail,view:window}));
 };
 window.addEventListener('click',earlyPlaylistClick,true);
 globalThis.document.addEventListener('pig-navigation-ready',()=>window.removeEventListener('click',earlyPlaylistClick,true),{once:true});
}
const deleteDialog=el('dialog',undefined,'delete-dialog');
const deleteTitle=el('h2','删除这张歌单？');
deleteTitle.id='delete-playlist-title';
const deleteName=el('p'), deleteMessage=el('p'), deleteActions=el('div',undefined,'delete-actions');
deleteMessage.setAttribute('role','status');
deleteDialog.setAttribute('aria-labelledby',deleteTitle.id);
const cancelDelete=el('button','取消'), confirmDelete=el('button','确认删除','confirm-delete');
cancelDelete.autofocus=true;
deleteActions.append(cancelDelete,confirmDelete);
deleteDialog.append(deleteTitle,deleteName,deleteMessage,deleteActions);
$('#playlist-picker').after(deleteDialog);
let deleteTarget=null;
function askDelete(list,song=null){
 if(deleteDialog.open)return;
 deleteTarget={list,song};
 deleteTitle.textContent=song?'从歌单移除这首歌？':'删除这张歌单？';
 deleteName.textContent=song?'将《'+song.name+'》从「'+list.name+'」移除。':'「'+list.name+'」及其中的歌曲记录将从我的歌单移除。';
 confirmDelete.textContent=song?'确认移除':'确认删除';
 deleteMessage.textContent='';
 deleteDialog.showModal();
 cancelDelete.focus();
}
cancelDelete.onclick=()=>deleteDialog.close();
deleteDialog.oncancel=e=>{if(confirmDelete.disabled)e.preventDefault();};
deleteDialog.onclose=()=>{deleteTarget=null;};
confirmDelete.onclick=async()=>{
 const owner=requestOwner;
 if(!deleteTarget||confirmDelete.disabled)return;
 const {list,song}=deleteTarget;
 confirmDelete.disabled=cancelDelete.disabled=true;
 deleteMessage.textContent='正在删除…';
 try{
  if(song){
   if(list.loading)await list.loading;
   const {total}=await api('pig/playlists/remove-song',{id:list.id,entryId:song.libraryEntryId});
   deleteDialog.close();
   if(owner===requestOwner && activeLibrary===list){
    const at=list.entries.findIndex(t=>t.libraryEntryId===song.libraryEntryId);
    list.entries=list.entries.filter(t=>t.libraryEntryId!==song.libraryEntryId);
    renderLibrary(list,total);
    const buttons=document.querySelectorAll('#results .owned-more');
    (buttons[Math.min(at,buttons.length-1)]||$('.owned-back'))?.focus({preventScroll:true});
    status('已从「'+list.name+'」移除《'+song.name+'》');
   }
   return;
  }
  await api('pig/playlists/delete',{id:list.id});
  deleteDialog.close();
  if(owner!==requestOwner)return;
  const keep=activeList===list.id?null:activeList;
  if(history.state?.pigPlaylist?.item?.id===list.id){
   musicRoute({kind:'library',selected:'',scrollY:0,query:'',searchKind:'song'},'replaceState',location.pathname+location.search);
  }
  await favorites(keep,false,true);
  if(!keep && requestOwner===owner+1){
   status('已删除「'+list.name+'」');
   $('#new-playlist').focus({preventScroll:true});
  }
 }catch(e){deleteMessage.textContent=e.message;}
 finally{confirmDelete.disabled=cancelDelete.disabled=false;}
};

async function openOwned(list){
 setNav('favorites');
 const owner=detailScreen(list.name,'我的歌单');
 activeList=list.id;activeLibrary={id:list.id,name:list.name,entries:[],hasMore:true};

 $('#save-list').hidden=true;
 try{
  await loadLibrarySongs();
  if(owner===requestOwner){
   $('#save-list').hidden=true;detailMore.hidden=false;bindMenu(detailMore,activeLibrary);
   return owner;
  }
 }catch(e){
  if(owner!==requestOwner)return;
  if(e.message==='歌单不存在'){
   detailMore.hidden=true;status(e.message);
  }else detailError(e,()=>openOwned(list));
 }finally{if(owner===requestOwner)$('#results').setAttribute('aria-busy','false');}
}
async function favorites(preferredId=null,refresh=false,initial=false,summary=null){
 if(!session && !await ensureMusicAccess())return;
 if(!initial)leavePlaylistRoute();
 const owner=++requestOwner;
 setNav('favorites');section('我的歌单','');render([]);status('正在读取我的歌单…');
 try{
  const data=summary || await api('pig/library'+(refresh?'?refresh=1':''));
  if(owner!==requestOwner)return;
  const box=$('#boards');box.replaceChildren();box.hidden=false;box.classList.add('owned-playlists');
  for(const list of data.lists){
   const row=el('div',undefined,'owned-row'),b=el('button',undefined,'owned-list');
   const artwork=coverUrl(list.img)||coverUrl(list.fallback);
   if(artwork){
    const thumb=image(artwork);thumb.className='owned-cover';
    const fallback=coverUrl(list.fallback);
    thumb.onerror=()=>{if(fallback && thumb.getAttribute('src')!==fallback)thumb.src=fallback;else{thumb.remove();b.classList.remove('has-cover');}};
    b.classList.add('has-cover');b.append(thumb);
   }
   row.dataset.position=String(list.position??box.children.length);row.dataset.pinRank=String(list.pinRank||0);
   b.dataset.list=list.id;b.append(el('b',list.name),el('small',ownedCount(list)));
   b.onclick=()=>enterPlaylist(list,true);
   const more=moreButton();bindMenu(more,list);row.append(b,more);
   box.append(row);
  }
  const reload=el('button','↻ 同步歌单','library-refresh');
  reload.onclick=()=>favorites(activeList,true);box.append(reload);
  const chosen=preferredId && data.lists.find(l=>l.id===preferredId);
  if(chosen)enterPlaylist(chosen,true);
  else{
   if(preferredId && history.state?.pigPlaylist?.item?.id===preferredId)leavePlaylistRoute();
   status(data.lists.length?'共 '+data.lists.length+' 张歌单':'还没有歌单，点「新建歌单」开始收藏。');
  }
 }catch(e){if(owner===requestOwner)status(e.message);}
}
function pickerBusy(value){for(const b of $('#playlist-picker').querySelectorAll('button:not(#picker-close)'))b.disabled=value;}
async function addToList(id){return api('pig/playlists/add',{id,songs:pendingSongs.map(plainSong),cover:pendingCover});}
async function openPicker(song=null,batch=null){if(!session && !await ensureMusicAccess())return;pendingSong=song;pendingSongs=batch|| (song?[song]:[]);pendingCover=batch?(activeCollection?.cover||batch.find(s=>s.img)?.img||''):'';createdPlaylist=null;const selected=pendingSongs;$('#picker-title').textContent=selected.length?'加入我的歌单':'新建歌单';$('#picker-song').textContent=batch?'保存当前歌单 · 共 '+selected.length+' 首歌曲':song?song.name+' · '+song.singer:'给喜欢的声音，留一个位置。';$('#playlist-name').value=batch?($('#results-heading').textContent||'收藏歌单'):'';$('#create-playlist').textContent=selected.length?'创建并加入':'创建歌单';$('#picker-status').textContent=selected.length?'正在读取歌单…':'';$('#playlist-options').replaceChildren();pickerBusy(false);$('#playlist-picker').showModal();if(!selected.length){$('#playlist-name').focus();return;}try{const data=await api('pig/library');if(pendingSongs!==selected)return;for(const list of data.lists){const button=el('button',list.name+' · '+list.total+' / 1000 首　＋','playlist-option');button.onclick=async()=>{pickerBusy(true);$('#picker-status').textContent='正在保存 '+selected.length+' 首歌曲…';try{const result=await addToList(list.id);$('#playlist-picker').close();status('已加入「'+list.name+'」 · '+result.added+' 首'+(result.skipped?'，已存在 '+result.skipped+' 首':''));}catch(e){$('#picker-status').textContent=e.message;pickerBusy(false);}};$('#playlist-options').append(button);}$('#picker-status').textContent='已用 '+data.lists.length+' / 30 个歌单 · 每张最多 1000 首';}catch(e){$('#picker-status').textContent=e.message;}}
$('#create-playlist-form').onsubmit=async e=>{e.preventDefault();const name=$('#playlist-name').value.trim();if(!name)return;if(pendingSongs.length>1000){$('#picker-status').textContent='每张歌单最多 1000 首，请减少本次保存的歌曲数量';return;}pickerBusy(true);$('#picker-status').textContent='正在保存歌单…';try{if(!createdPlaylist)createdPlaylist=await api('pig/playlists',{name,cover:pendingCover});const list=createdPlaylist;const result=pendingSongs.length?await addToList(list.id):null;$('#playlist-picker').close();status('已创建「'+list.name+'」'+(result?' · 加入 '+result.added+' 首歌曲':''));if(!pendingSongs.length)await favorites(list.id);}catch(e){$('#picker-status').textContent=e.message;pickerBusy(false);}finally{pickerBusy(false);}};
$('#new-playlist').onclick=()=>openPicker();$('#add-current').onclick=()=>{if(current)openPicker(current);};$('#picker-close').onclick=()=>$('#playlist-picker').close();
$('#search-form').onsubmit=e=>{e.preventDefault();search();};$('#search-kind').onchange=e=>{searchKind=e.target.value;$('#query').placeholder=searchKind==='song'?'搜索歌曲或歌手':'搜索歌单';if($('#query').value.trim())search();};$('#more').onclick=async()=>{
 const button=$('#more'), owner=requestOwner;button.disabled=true;
 try{if(activeLibrary)await loadLibrarySongs(true);else if(activeCollection)await loadCollectionPage();else{page++;await search(true);}}
 catch(e){if(owner===requestOwner)status(e.message);}
 finally{button.disabled=false;}
};$('#back-home').onclick=()=>history.state?.pigPlaylist?.kind==='detail'?history.back():home();document.querySelectorAll('[data-keyword]').forEach(b=>b.onclick=()=>playlists(b.dataset.keyword));document.querySelectorAll('.music-nav button').forEach(b=>b.onclick=()=>({home,charts,favorites,playlists}[b.dataset.view])());$('#shuffle-playlists').onclick=()=>playlists(playlistTheme,true);
$('#login-open').onclick=()=>void ensureMusicAccess();
$('#login-close').onclick=()=>login.close();
$('#tv-link').href='/';$('#passport-link').href='/start';authUI();
async function openLibrary(initialRequest){
 const initialOwner=requestOwner;
 checkingAccount=true;status('正在读取我的歌单…');
 try{
  const result=await (initialRequest || fetch(apiBase+'pig/library?bootstrap=1',{cache:'no-store',signal:AbortSignal.timeout(20000)})
    .then(async r=>({status:r.status,data:await r.json()})));
  checkingAccount=false;
  if(result.status===401){
   session=null;authUI();
   if(requestOwner===initialOwner){
    status('请验证账号以读取我的歌单。');
    const verify=el('button','验证账号','detail-retry');verify.onclick=()=>favorites();$('#status').append(verify);
   }
   return;
  }
  if(result.status===403){session=null;musicDenied=true;authUI();status('音乐权限未开通或已到期，请查看账号与权限。');return;}
  if(result.status!==200 || !result.data.viewer || !Array.isArray(result.data.lists))throw Error('歌单暂时没有响应');
  const {viewer,lists}=result.data;
  musicDenied=!viewer.active;session=viewer.active?{username:viewer.displayName,token:'sso'}:null;
  authUI();$('#sso-logout').hidden=!session;
  if(musicDenied){status('音乐权限未开通或已到期，请查看账号与权限。');return;}
  lists.forEach(decodeCatalogRow);
  if(requestOwner!==initialOwner)return;
  if(!await showMusicRoute(history.state?.pigPlaylist,result.data))await favorites(null,false,true,result.data);
 }catch{
  checkingAccount=false;
  if(requestOwner===initialOwner){
   status('歌单暂时没有加载成功。');
   const retry=el('button','重新加载','detail-retry');retry.onclick=()=>openLibrary();$('#status').append(retry);
  }
 }
}
const initialLibrary=openLibrary(bootstrap);
setInterval(()=>{if(!unified||!session)return;const currentSession=session;fetch(apiBase+'pig/session').then(async r=>{const inactive=r.status===401||r.status===403||(r.ok&&!(await r.json()).active);if(inactive&&session===currentSession){session=null;authUI();++playOwner;audio.pause();status('登录或音乐权限已失效，请重新验证账号。');}}).catch(()=>{});},60000);

for(const media of [audio,document.getElementById('local-audio')])media.addEventListener('play',()=>globalThis.document.querySelectorAll('video').forEach(video=>video.pause()));
return {pause:()=>{pauseMain();status('音乐已暂停，点播放继续听。');document.getElementById('local-audio').pause();},openDownloads:()=>localLibrary.open()};
}
