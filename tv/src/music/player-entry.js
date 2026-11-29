import template from '../../public/pig-music/body.html';
import { mountMusic } from '../../public/pig-music/app.js';

// The home and music routes stream the signed-in viewer's summary with their private HTML.
function readSeed() {
  if(performance.now()>30000)return null;
  const node=document.getElementById('pig-music-seed');
  if(!node)return null;
  try{return JSON.parse(node.textContent);}catch{return null;}
}

async function firstLibrary() {
  let seed=readSeed();
  if(!seed && location.pathname==='/listen' && document.readyState==='loading'){
    seed=await new Promise(resolve=>{
      const finish=value=>{observer.disconnect();clearTimeout(timer);resolve(value);};
      const observer=new MutationObserver(()=>{const data=readSeed();if(data)finish(data);});
      const timer=setTimeout(()=>finish(null),600);
      observer.observe(document.body,{childList:true,subtree:true});
    });
  }
  if(seed)return seed;
  try {
    const response=await fetch('/listen-api/pig/library?bootstrap=1',{cache:'no-store',signal:AbortSignal.timeout(20000)});
    return {status:response.status,data:await response.json()};
  } catch {return {status:503,data:{error:'歌单暂时没有响应'}};}
}

function scopedDocument(root, host) {
  return new Proxy(document, {get(target, key) {
    if (['querySelector', 'querySelectorAll', 'getElementById'].includes(key)) return root[key].bind(root);
    if (key === 'body' || key === 'documentElement') return host;
    const value = target[key];
    return typeof value === 'function' ? value.bind(target) : value;
  }});
}

class PigMusicPlayer extends HTMLElement {
  static get observedAttributes() { return ['data-view']; }
  connectedCallback() { this.start(); }
  attributeChangedCallback() { this.start(); }

  async start() {
    if (!this.isConnected || this.dataset.view !== 'visible' || this.pending || this.player) return;
    this.pending = true;
    const root = this.shadowRoot || this.attachShadow({mode:'open'});
    const status = document.createElement('p');
    status.setAttribute('role','status');
    status.textContent = '正在读取我的歌单…';
    root.replaceChildren(status);
    try {
      const bootstrap=firstLibrary();
      root.innerHTML = template;
      this.player = mountMusic(scopedDocument(root, this), window.fetch.bind(window), url => location.assign(url), bootstrap);
    } catch {
      status.textContent = '音乐界面暂时无法加载。';
      const retry = document.createElement('button');
      retry.textContent = '重试'; retry.onclick = () => this.start();
      root.replaceChildren(status, retry);
    } finally { this.pending = false; }
  }
  pauseMusic() { this.player?.pause(); }
  openDownloads() { this.player?.openDownloads(); }
}

if (!customElements.get('pig-music-player')) customElements.define('pig-music-player', PigMusicPlayer);


// Before React is ready, the native music link would reload the whole TV shell.
if (location.pathname === '/' && !document.documentElement.hasAttribute('data-pig-navigation-ready')) {
  const earlyMusic = event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (!event.target.closest?.('.pig-service-switch a[href="/listen"]') || location.pathname !== '/') return;
    const player = document.querySelector('pig-music-player');
    if (!player) return;
    event.preventDefault();
    event.stopPropagation();
    player.dataset.earlyMusic = '';
    player.dataset.view = 'visible';
    // A working player stays usable during slow hydration, including an active song.
    setTimeout(() => {
      if (!player.player && player.hasAttribute('data-early-music') && location.pathname === '/') location.assign('/listen');
    }, 4000);
  };
  document.addEventListener('click', earlyMusic, true);
  document.addEventListener('pig-navigation-ready', () => document.removeEventListener('click', earlyMusic, true), {once:true});
}
