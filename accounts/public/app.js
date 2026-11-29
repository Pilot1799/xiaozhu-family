const byId = (id) => document.getElementById(id);
const main = byId('main');
const admin = location.pathname === '/admin';
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
let toastTimer;
const tell = (message, failure = false) => {
  const toast = byId('toast');
  toast.textContent = message;
  toast.hidden = false;
  toast.classList.toggle('failure', failure);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
};
async function api(path, data) {
  const response = await fetch(path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || '请求失败，请重试');
  return body;
}
function header(user) {
  byId('header-actions').innerHTML = user
    ? '<span class="header-account">' + esc(user.username) + (user.admin ? ' · 机主' : '') + '</span>' +
      (user.admin ? '<a class="button" href="/admin">机主后台</a>' : '') +
      '<button type="button" data-action="signout" class="quiet">退出</button>'
    : '';
}
function loginForm(needsSetup) {
  return `<section class="portal"><div class="panel">
    <div class="heading"><h2>${needsSetup ? '首次设置 · 创建机主账号' : '登录小猪家庭版'}</h2></div>
    ${needsSetup ? '<p class="intro">这台设备还没有管理员。创建后，音乐、影视、阅读三条线共用这个账号；家人账号稍后由你在后台添加。</p>' : '<p class="intro">一个账号通吃音乐、影视、阅读。</p>'}
    <form id="auth" class="stack">
      <label>用户名<input name="username" autocomplete="username" required pattern="[A-Za-z0-9][A-Za-z0-9_.\\-]{2,39}" minlength="3" maxlength="40"></label>
      <label>密码<input name="password" type="password" autocomplete="${needsSetup ? 'new-password' : 'current-password'}" required minlength="8" maxlength="128"></label>
      <button type="submit">${needsSetup ? '创建并进入' : '登录'}</button>
    </form>
  </div></section>`;
}
function home(user) {
  const rights = user.rights || {};
  const lines = ['ting', 'kan'].map((key) => {
    const r = rights[key] || {};
    return '<span class="badge ' + (r.active ? '' : 'off') + '">' + (key === 'ting' ? '听歌' : '看剧') + (r.active ? '可用' : '已停用') + '</span>';
  }).join(' ');
  return `<section class="portal">
    <div class="hero"><div>
      <h1>你好，${esc(user.username)}</h1>
      <p class="intro">一个账号通吃音乐、影视、阅读，各人歌单、书架、进度分开保存。</p>
    </div><div class="actions">${lines}</div></div>
    <div class="services grid">
      <div class="service panel"><h3>音乐</h3><p class="intro">搜索、榜单、自建歌单，Subsonic 客户端也可连入。</p><a class="button" href="/sso/start?next=%2Flisten%2F">打开音乐</a></div>
      <div class="service panel"><h3>影视</h3><p class="intro">分类、搜索、排行榜、续看，首个可播线路先播。</p><a class="button" href="/sso/start">打开影视</a></div>
      <div class="service panel"><h3>阅读</h3><p class="intro">排行榜、搜索、书架、进度跨设备续读。</p><a class="button" href="/read/">打开阅读</a></div>
    </div>
    ${user.admin ? '<div class="section"><a class="button quiet" href="/admin">进入机主后台</a></div>' : ''}
  </section>`;
}
async function render() {
  const state = await api('/api/state');
  header(state.user);
  if (state.needsSetup && !admin) { main.innerHTML = loginForm(true); return; }
  if (!state.user) { main.innerHTML = admin ? '<section class="portal"><div class="panel"><h2>请以机主账号登录</h2><p class="intro">管理后台仅对机主开放。</p><a class="button" href="/start">去登录</a></div></section>' : loginForm(false); return; }
  if (admin) { location.href = '/admin'; return; }
  main.innerHTML = home({ ...state.user, rights: state.rights });
}
document.addEventListener('submit', async (event) => {
  const form = event.target.closest('form');
  if (!form) return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  try {
    if (form.id === 'auth') {
      const state = await api('/api/state');
      if (state.needsSetup) {
        await api('/api/setup', { ...data, isAdmin: true });
      } else {
        await api('/api/auth/login', data);
      }
      location.reload();
    }
  } catch (error) {
    tell(error.message, true);
  }
});
document.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  if (target.dataset.action === 'signout') {
    try {
      await api('/api/auth/signout', {});
      location.href = '/start';
    } catch (error) {
      tell(error.message, true);
    }
  }
});
render().catch(() => { main.innerHTML = '<p class="error">暂时连接不上，请刷新页面。</p>'; });
