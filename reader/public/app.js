import {mountAccountMenu} from './account-menu.mjs';
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
mountAccountMenu(document.querySelector('.pig-account-menu'),{endpoint:'/read/api/session'});
let user=null,tab='shelf',searchResults=[],ranks=[],rankIndex=0,shelf=[],current=null,chapters=[],chapterIndex=0,page=0,pages=1,loading=false,operation=0,libraryOperation=0,touchX=null,touchY=null,toastTimer;
const safeRead=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
let prefs={size:22,font:'serif',theme:'system',...safeRead('pig-reader-settings-v1',{})};
prefs.size=Math.max(16,Math.min(32,Number(prefs.size)||22));if(!['serif','sans','kai','yahei'].includes(prefs.font))prefs.font='serif';if(prefs.theme==='green')prefs.theme='gray';if(!['system','paper','white','gray','dark'].includes(prefs.theme))prefs.theme='system';
const progressKey=()=> 'pig-reading-v1:'+user?.subject;
const recent=()=>{const data=safeRead(progressKey(),[]);return Array.isArray(data)?data.slice(0,10):[];};
function toast(message){clearTimeout(toastTimer);$('#toast').textContent=message;$('#toast').hidden=false;toastTimer=setTimeout(()=>$('#toast').hidden=true,3500);}
function showLogin(){if(!$('#login').open)$('#login').showModal();}
async function api(path,body,method){const r=await fetch('/read/api/'+path,{method:method||(body?'POST':'GET'),headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});const d=await r.json();if(!r.ok){if(r.status===401)showLogin();if(r.status===403&&current){closeReader();}throw Error(d.error||'加载失败，请重试');}return d;}
const shelfIntro=el('section',undefined,'shelf-intro');$('#books').before(shelfIntro);
function tabs(next){shelfIntro.replaceChildren();shelfIntro.hidden=true;tab=next;all('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===next)));$('#heading').textContent=({rank:'排行榜',shelf:'我的书架',search:'搜索图书',recent:'最近阅读'})[next];$('#rank-filter').hidden=true;$('#status').textContent='';}
async function show(next){tabs(next);const owner=++libraryOperation;$('#books').replaceChildren();$('#count').textContent='';if(!user)return;try{if(next==='rank'){$('#status').textContent='正在更新排行榜…';const data=await api('ranks');if(owner!==libraryOperation)return;ranks=data.groups;rankIndex=Math.max(0,Math.min(rankIndex,ranks.length-1));const filter=$('#rank-filter');filter.replaceChildren();ranks.forEach((g,i)=>{const option=el('option',g.title);option.value=String(i);filter.append(option);});filter.value=String(rankIndex);filter.hidden=!ranks.length;renderRank();}else if(next==='shelf'){ $('#status').textContent='正在打开书架…';const data=await api('shelf');if(owner!==libraryOperation)return;shelf=data.items;await showShelf(owner);}else if(next==='search'){render(searchResults);$('#query').focus();}else{render(recent());$('#count').textContent='本设备 · 最近 10 本';}if(owner===libraryOperation)$('#status').textContent=next==='rank'&&!ranks.length?'暂时没有可用排行榜。':'';}catch(e){if(owner===libraryOperation)$('#status').textContent=e.message;}}
async function showShelf(owner){
 const last=recent()[0];
 $('#count').textContent=shelf.length>=90?shelf.length+' / 100 本':shelf.length?shelf.length+' 本':'';
 if(shelf.length)render(shelf);else $('#books').replaceChildren();
 if(last){
  const resume=el('button','继续读《'+last.name+'》 · '+(last.chapterTitle||('第 '+(last.chapterIndex+1)+' 章')),'book-action');
  resume.onclick=()=>readBook(last);shelfIntro.replaceChildren(resume);shelfIntro.hidden=false;return;
 }
 if(shelf.length)return;
 const data=ranks.length?ranks:(await api('ranks')).groups;
 if(owner!==libraryOperation)return;
 ranks=data;
 const seen=new Set(),picks=data.flatMap(g=>g.items||[]).filter(b=>{const key=b.name+'|'+b.author;if(seen.has(key))return false;seen.add(key);return true;}).slice(0,3);
 if(!picks.length){render([]);return;}
 shelfIntro.replaceChildren(el('h3','从这三本开始'));shelfIntro.hidden=false;
 render(picks,true);
}
function render(items,discovery=false){const box=$('#books');box.replaceChildren();if(!items.length){box.append(el('p',({rank:'榜单暂未更新，稍后再来看看。',shelf:'书架还是空的。搜索喜欢的书，点「加入书架」。',search:'输入书名或作者，找一本想读的书。',recent:'读到哪里，会自动记在这台设备上。'})[tab],'empty'));return;}
 for(const [position,b] of items.entries()){const card=el('div',undefined,'book'),open=el('button',undefined,'book-open'),cover=el('div',undefined,'book-cover');open.setAttribute('aria-label','阅读 '+b.name);cover.append(el('span',b.name));if(/^https?:\/\//.test(b.cover||'')){const img=el('img');img.src=b.cover;img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';img.onerror=()=>img.remove();cover.append(img);}if(tab==='rank')cover.append(el('em',String(position+1).padStart(2,'0'),'rank-number'));open.append(cover,el('strong',b.name),el('p',b.author||'佚名'));open.onclick=async()=>{open.disabled=true;try{const book=b.id?b:await api('resolve',{ticket:b.ticket});await readBook(book);}catch(e){toast(e.message);}finally{open.disabled=false;}};card.append(open);
 if(discovery){const first=el('button','读第一章','book-action');first.onclick=()=>open.click();card.append(first);}
 const saved=recent().find(x=>x.id===b.id);if(b.status)card.append(el('p',b.status+(b.lastChapter?' · '+b.lastChapter:'')));if(saved)card.append(el('p',`${saved.chapterTitle||'继续阅读'} · ${saved.percent||0}%`));const action=el('button',tab==='shelf'&&!discovery?'移出书架':shelf.some(x=>x.id&&x.id===b.id)?'已在书架':'＋ 加入书架','book-action');action.onclick=async()=>{action.disabled=true;try{if(tab==='shelf'&&!discovery){await api('shelf/'+b.id,null,'DELETE');shelf=shelf.filter(x=>x.id!==b.id);if(tab==='shelf')await show('shelf');}else{const book=b.id?b:await api('resolve',{ticket:b.ticket});await api('shelf/'+book.id,{});if(!shelf.some(x=>x.id===book.id))shelf.push(book);Object.assign(b,book);action.textContent='已在书架';toast('已加入书架');if(discovery && tab==='shelf')await show('shelf');}}catch(e){toast(e.message);}finally{action.disabled=false;}};card.append(action);box.append(card);}}
function renderRank(){const group=ranks[rankIndex];render(group?.items||[]);$('#count').textContent=group?'推荐顺序 · 每小时更新':'';}
$('#rank-filter').onchange=e=>{rankIndex=Number(e.target.value);renderRank();};
$('#search-form').onsubmit=async e=>{e.preventDefault();const q=$('#query').value.trim();if(!q)return;tabs('search');const owner=++libraryOperation;$('#books').replaceChildren();$('#count').textContent='';$('#status').textContent='正在找书…';try{const data=await api('search?q='+encodeURIComponent(q));if(owner!==libraryOperation)return;searchResults=data.items;render(searchResults);$('#count').textContent=searchResults.length+' 本';$('#status').textContent=searchResults.length?'':'没有找到，试试完整书名或作者。';}catch(e){if(owner===libraryOperation)$('#status').textContent=e.message;}};
all('[data-tab]').forEach(b=>b.onclick=()=>show(b.dataset.tab));
async function refreshSession(){const profile=await api('session');user=profile;$('#username').textContent=profile.displayName;if(profile.active===false){if(current)closeReader();throw Error('阅读权限已到期或未开通，请在账号与权限中查看。');}return profile;}
async function init(){try{user=await refreshSession();await syncProgress().catch(()=>{});if($('#login').open)$('#login').close();await show('shelf');}catch(e){$('#status').textContent=e.message;}}
$('#login-form').onsubmit=async e=>{e.preventDefault();const form=e.target,button=form.querySelector('button');button.disabled=true;$('#login-status').textContent='正在登录…';try{await api('login',Object.fromEntries(new FormData(form)));form.elements.password.value='';$('#login-status').textContent='';await init();}catch(e){$('#login-status').textContent=e.message;}finally{button.disabled=false;}};
$('#logout').onclick=async()=>{await api('logout',{}).catch(()=>{});location.assign('/account/logout');};
$('#music-link').href='/music/';$('#tv-link').href='/';
function applyPrefs(){const themes={system:['var(--ui-page)','var(--ui-text)'],paper:['#eee5d2','#38372e'],white:['#fbfbf7','#303630'],gray:['#e4e4e6','#333335'],dark:['#202020','#e6e6e8']},fonts={serif:'"Pig Song","Songti SC",SimSun,serif',sans:'-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif',kai:'"Pig Kai","Pig Kai Full",STKaiti,KaiTi,serif',yahei:'"Microsoft YaHei","微软雅黑","Pig Sans",sans-serif'};document.documentElement.style.setProperty('--paper',themes[prefs.theme][0]);document.documentElement.style.setProperty('--ink',themes[prefs.theme][1]);document.documentElement.style.setProperty('--read-size',prefs.size+'px');document.documentElement.style.setProperty('--read-font',fonts[prefs.font]);$('#reader').dataset.theme=prefs.theme;$('#font-size').value=prefs.size;$('#size-label').value=prefs.size;$('#font').value=prefs.font;all('[data-theme]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.theme===prefs.theme)));try{localStorage.setItem('pig-reader-settings-v1',JSON.stringify(prefs));}catch{}}
function paginate(fraction=pages>1?page/(pages-1):0){if(!current||!$('#viewport').clientWidth)return;const v=$('#viewport');v.style.setProperty('--page-width',v.clientWidth+'px');v.scrollLeft=0;pages=Math.max(1,Math.ceil(($('#text').scrollWidth+32)/(v.clientWidth+32)));page=Math.max(0,Math.min(pages-1,Math.round(fraction*(pages-1))));position();}
function position(){if(!current)return;$('#viewport').scrollLeft=page*($('#viewport').clientWidth+32);$('#progress').textContent=`第 ${page+1} / ${pages} 页 · 全书 ${Math.min(100,Math.round((chapterIndex+(page+1)/pages)/Math.max(1,chapters.length)*100))}%`;$('#previous').disabled=loading||(chapterIndex===0&&page===0);$('#next').disabled=loading||(chapterIndex>=chapters.length-1&&page>=pages-1);saveProgress();}
let progressTimer;
const unsent = new Map();
function remember(items) {
  try { localStorage.setItem(progressKey(), JSON.stringify(items.slice(0,10))); } catch {}
}
function queueProgress(item) {
  const owner = user.subject;
  const key = owner + '/' + item.id;
  unsent.set(key,item);
  clearTimeout(progressTimer);
  progressTimer = setTimeout(flushProgress, 500);
}
function flushProgress() {
  if (!user) return;
  for (const [key,item] of unsent) {
    if (!key.startsWith(user.subject + '/')) continue;
    unsent.delete(key);
    fetch('/read/api/progress', {method:'POST', keepalive:true, headers:{'Content-Type':'application/json'}, body:JSON.stringify(item)})
      .then(r=>{if (!r.ok) throw Error();}).catch(()=>{
        if (!unsent.has(key) || unsent.get(key).at < item.at) unsent.set(key,item);
      });
  }
}
async function syncProgress() {
  const owner = user?.subject;
  if (!owner) return;
  const remote = await api('progress');
  if (user?.subject !== owner) return;
  const merged = new Map(remote.items.map(row => [row.id,row]));
  for (const row of recent()) {
    if (row.at > (merged.get(row.id)?.at || 0)) { merged.set(row.id,row);queueProgress(row); }
  }
  remember([...merged.values()].sort((a,b)=>b.at-a.at));
}
function saveProgress(){if(!current||loading||!user)return;const item={id:current.id,name:current.name,author:current.author,cover:current.cover,chapterIndex,chapterTitle:chapters[chapterIndex]?.title||'',fraction:pages>1?page/(pages-1):0,percent:Math.min(100,Math.round((chapterIndex+(page+1)/pages)/Math.max(1,chapters.length)*100)),at:Date.now()};remember([item,...recent().filter(x=>x.id!==item.id)]);queueProgress(item);}
let fontRequest=0, fontStyles;
function ensureReadingFonts(){
 if(!fontStyles)fontStyles=new Promise((resolve,reject)=>{
  const link=document.createElement('link');link.rel='stylesheet';link.href='/read/fonts.css';
  link.onload=resolve;link.onerror=()=>{link.remove();fontStyles=null;reject(Error('字体加载失败'));};
  document.head.append(link);
 });
 return fontStyles;
}
async function loadReadingFont(fraction){const owner=++fontRequest;const families={serif:'Pig Song',kai:'Pig Kai',yahei:'Pig Sans'};$('#font-status').textContent=families[prefs.font]?'正在加载字体…':'';try{if(families[prefs.font]){await ensureReadingFonts();await document.fonts.load(prefs.size+'px "'+families[prefs.font]+'"',($('#text').textContent||'阅读字体').slice(0,10000));}await document.fonts.ready;if(owner!==fontRequest)return;$('#font-status').textContent=prefs.font==='yahei'?'优先使用设备上的微软雅黑；未安装时使用兼容黑体。':'字体已应用';if(current&&!loading)requestAnimationFrame(()=>paginate(fraction));}catch{if(owner===fontRequest)$('#font-status').textContent='字体加载暂未完成，请重新选择重试。';}}
async function readBook(book){const owner=++operation;current=book;chapters=[];$('#book-title').textContent=book.name;$('#reader').hidden=false;document.body.classList.add('reading');$('#library').inert=true;$('.pig-shell').inert=true;$('#chapter-title').textContent='正在打开目录…';$('#text').replaceChildren(el('p','正在打开图书…'));loading=true;applyPrefs();try{const data=await api('books/'+book.id+'/chapters');if(owner!==operation)return;chapters=data.items;$('#toc-status').textContent=(data.status?data.status+' · ':'')+'共 '+chapters.length+' 章'+(data.stale?' · 暂用已保存目录':'');if(!chapters.length)throw Error('目录暂时不可用，请稍后重试');const previous=recent().find(x=>x.id===book.id);await loadChapter(Math.min(previous?.chapterIndex||0,chapters.length-1),previous?.fraction||0);}catch(e){if(owner===operation){loading=false;$('#text').replaceChildren(el('p',e.message,'read-error'));$('#progress').textContent='';toast(e.message);}}}
async function loadChapter(index,fraction=0){if(!current||index<0||index>=chapters.length)return;const owner=++operation;loading=true;$('#previous').disabled=true;$('#next').disabled=true;$('#text').replaceChildren(el('p','正在加载正文…'));$('#viewport').scrollLeft=0;$('#chapter-title').textContent=chapters[index].title;$('#progress').textContent='';try{const data=await api('books/'+current.id+'/content?index='+index);if(owner!==operation)return;chapterIndex=index;$('#text').replaceChildren(el('h2',data.title||chapters[index].title));for(const p of data.content.split(/\n+/).filter(x=>x.trim()))$('#text').append(el('p',p.trim()));loading=false;requestAnimationFrame(()=>paginate(fraction));void loadReadingFont(fraction);}catch(e){if(owner===operation){loading=false;$('#text').replaceChildren(el('p',e.message,'read-error'));const retry=el('button','重新加载');retry.onclick=()=>loadChapter(index,fraction);$('#text').append(retry);$('#previous').disabled=index===0;$('#next').disabled=index>=chapters.length-1;toast(e.message);}}}
async function flip(dir){if(loading||!current)return;const next=page+dir;if(next<0){await loadChapter(chapterIndex-1,1);}else if(next>=pages){await loadChapter(chapterIndex+1,0);}else{page=next;position();}}
function closeReader(){saveProgress();++operation;current=null;loading=false;$('#reader').hidden=true;document.body.classList.remove('reading');$('#library').inert=false;$('.pig-shell').inert=false;show('shelf');}
$('#back').onclick=closeReader;$('#previous').onclick=()=>flip(-1);$('#next').onclick=()=>flip(1);
$('#viewport').addEventListener('touchstart',e=>{if(e.touches.length!==1)return;touchX=e.touches[0].clientX;touchY=e.touches[0].clientY;},{passive:true});$('#viewport').addEventListener('touchend',e=>{if(touchX===null)return;const dx=e.changedTouches[0].clientX-touchX,dy=e.changedTouches[0].clientY-touchY;touchX=null;if(Math.abs(dx)>50&&Math.abs(dx)>Math.abs(dy)*1.5)flip(dx<0?1:-1);},{passive:true});
document.addEventListener('keydown',e=>{if(!current||$('dialog[open]'))return;if(['ArrowLeft','ArrowRight',' '].includes(e.key)){e.preventDefault();flip(e.key==='ArrowLeft'?-1:1);}});
$('#settings-open').onclick=()=>$('#settings').showModal();all('[data-close]').forEach(b=>b.onclick=()=>$('#'+b.dataset.close).close());
function preferenceChange(fn){const fraction=pages>1?page/(pages-1):0;fn();applyPrefs();requestAnimationFrame(()=>paginate(fraction));void loadReadingFont(fraction);}
$('#font-size').oninput=e=>preferenceChange(()=>prefs.size=Number(e.target.value));$('#font').onchange=e=>preferenceChange(()=>prefs.font=e.target.value);all('[data-theme]').forEach(b=>b.onclick=()=>preferenceChange(()=>prefs.theme=b.dataset.theme));
function renderChapters(){const q=$('#toc-query').value.trim(),box=$('#chapters');box.replaceChildren();const filtered=chapters.filter(c=>!q||c.title.includes(q));for(const c of filtered){const b=el('button',c.title);b.setAttribute('aria-current',String(c.index===chapterIndex));b.onclick=()=>{$('#toc').close();loadChapter(c.index);};box.append(b);}if(!filtered.length)box.append(el('p','没有匹配的章节'));}
$('#toc-refresh').onclick=async()=>{if(!current)return;const button=$('#toc-refresh');button.disabled=true;$('#toc-status').textContent='正在更新目录…';try{const data=await api('books/'+current.id+'/chapters?refresh=1');chapters=data.items;renderChapters();$('#toc-status').textContent=(data.status?data.status+' · ':'')+'共 '+chapters.length+' 章'+(data.stale?' · 暂用已保存目录':' · 已更新');toast(data.stale?'更新暂未成功，先使用已有目录':'目录已更新');}catch(e){$('#toc-status').textContent=e.message;}finally{button.disabled=false;}};
$('#toc-open').onclick=()=>{$('#toc-query').value='';renderChapters();$('#toc').showModal();$('#chapters [aria-current=true]')?.scrollIntoView({block:'center'});};$('#toc-query').oninput=renderChapters;
let resize;window.addEventListener('resize',()=>{clearTimeout(resize);resize=setTimeout(()=>paginate(),150);});document.addEventListener('visibilitychange',()=>{if(document.hidden){saveProgress();flushProgress();}else if(user)refreshSession().then(syncProgress).catch(e=>toast(e.message));});window.addEventListener('pagehide',()=>{saveProgress();flushProgress();});applyPrefs();init();

const embedded=document.documentElement.dataset.embedded==='true';
if(embedded){
 const reader=$('#reader');
 const report=()=>parent.postMessage({type:'pig-reader-book',open:!reader.hidden},location.origin);
 new MutationObserver(report).observe(reader,{attributes:true,attributeFilter:['hidden']});
 report();
}
setInterval(()=>{if(user&&(!embedded||window.frameElement?.getClientRects().length))refreshSession().catch(e=>{if(current)closeReader();toast(e.message);});},60000);
