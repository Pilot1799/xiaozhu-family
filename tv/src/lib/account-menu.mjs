// Shared by TV, music (including /listen/) and reading. No persistent account cache.
const day = 86400000;
export function accountMenuRows(rights = {}, now = Date.now()) {
  const normalize = value => {
    const r = value || {}, expiresAt = Number.isFinite(r.expiresAt) ? r.expiresAt : null;
    const expired = !r.permanent && expiresAt !== null && expiresAt <= now;
    const active = Boolean(r.active && !r.paused && !expired);
    const text = r.paused ? '已暂停' : expired ? '已过期 · 剩余 0 天'
      : !active ? '未开通 · 剩余 0 天' : r.permanent ? '永久有效'
      : expiresAt === null ? '有效期以账号为准'
      : expiresAt - now < day ? '剩余不足 1 天' : `剩余 ${Math.ceil((expiresAt - now) / day)} 天`;
    return {...r, active, expiresAt, text};
  };
  const ting = normalize(rights?.ting), kan = normalize(rights?.kan);
  const available = [ting, kan].filter(r => r.active);
  const dates = (available.length ? available : [ting, kan]).map(r => r.expiresAt).filter(Number.isFinite);
  const read = normalize({active: available.length > 0, permanent: available.some(r => r.permanent),
    paused: !available.length && [ting, kan].some(r => r.paused), expiresAt: dates.length ? Math.max(...dates) : null});
  return [['ting','音乐',ting],['kan','TV',kan],['read','阅读',read]].map(([key,label,r])=>({key,label,...r}));
}

/** @param {HTMLDetailsElement|null} menu @param {{endpoint:string}} options */
export function mountAccountMenu(menu, {endpoint}) {
  const box = menu?.querySelector('[data-account-access]');
  if (!menu || !box) return () => {};
  let profile = null, receivedAt = 0, serverAt = 0, lastAttempt = -Infinity, pending = null;
  let timer = null, controller = null, disposed = false, failure = '';
  const node = (tag,text,css) => {const e=document.createElement(tag);e.textContent=text;if(css)e.className=css;return e;};
  const now = () => serverAt + Math.max(0,performance.now()-receivedAt);
  function render() {
    if (disposed) return;
    box.hidden = false;box.replaceChildren();
    if (failure) {box.append(node('p',failure,'pig-access-note'));return;}
    if (!profile) {box.append(node('p','正在读取权限…','pig-access-note'));return;}
    box.append(node('p','服务有效期','pig-access-title'));
    const list=document.createElement('dl');
    for (const r of accountMenuRows(profile.rights,now())) {
      const row=document.createElement('div');row.className='pig-access-row';
      row.append(node('dt',r.label),node('dd',r.text,r.active?'':'pig-access-inactive'));list.append(row);
    }
    box.append(list);
  }
  function schedule() {
    clearTimeout(timer);
    if (disposed || !menu.open || document.hidden) return;
    const until=profile?accountMenuRows(profile.rights,now()).filter(r=>r.active&&!r.permanent&&r.expiresAt!==null).map(r=>r.expiresAt-now()).filter(v=>v>0):[];
    const delay=Math.max(250,Math.min(60000,...until)+20);
    timer=setTimeout(()=>{render();if(performance.now()-lastAttempt>=60000)void refresh();else schedule();},delay);
  }
  function refresh() {
    if (disposed || !menu.open || document.hidden) return Promise.resolve();
    render();
    if (pending) return pending;
    if (performance.now()-lastAttempt<30000) {schedule();return Promise.resolve();}
    lastAttempt=performance.now();controller=new AbortController();
    const timeout=setTimeout(()=>controller?.abort(),12000);
    pending=(async()=>{
      try {
        const response=await fetch(endpoint,{cache:'no-store',credentials:'same-origin',signal:controller.signal});
        if(response.status===401){profile=null;failure='请登录后查看权限';return;}
        if(!response.ok)throw new Error('Unavailable');
        const data=await response.json();
        if(!data.rights||typeof data.rights!=='object')throw new Error('Missing rights');
        profile=data;receivedAt=performance.now();serverAt=Number.isFinite(data.serverTime)?data.serverTime:Date.now();failure='';
      } catch {
        // Do not turn a network error into a false zero-day or permanent grant.
        failure='权限暂时无法读取，请在「账号与权限」中查看';
      } finally {
        clearTimeout(timeout);pending=null;
        if(!disposed){render();schedule();}
      }
    })();
    return pending;
  }
  const toggle=()=>{if(menu.open)void refresh();else clearTimeout(timer);};
  const visible=()=>{if(document.hidden)clearTimeout(timer);else if(menu.open)void refresh();};
  menu.addEventListener('toggle',toggle);document.addEventListener('visibilitychange',visible);window.addEventListener('focus',visible);
  if(menu.open)void refresh();
  return ()=>{disposed=true;clearTimeout(timer);controller?.abort();menu.removeEventListener('toggle',toggle);document.removeEventListener('visibilitychange',visible);window.removeEventListener('focus',visible);};
}
