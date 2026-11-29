const byId = (id) => document.getElementById(id);
const main = byId('main');
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
let toastTimer;
const tell = (message, failure = false) => {
  const toast = byId('toast');
  toast.textContent = message;
  toast.hidden = false;
  toast.classList.toggle('failure', failure);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4000);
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
const views = { overview: '概览', accounts: '家人账号', sources: '内容源' };
function shell(view) {
  byId('header-actions').innerHTML =
    '<span class="header-account">机主后台</span><a class="button quiet" href="/start">返回账号页</a>';
  main.innerHTML = `
    <div class="tabs">${Object.entries(views).map(([key, label]) =>
      '<button type="button" data-view="' + key + '" class="' + (view === key ? 'active' : '') + '">' + label + '</button>').join('')}</div>
    <div id="view"></div>`;
}
const healthLine = (s) => {
  const ok = s.ok ? '已连通' : '未连通';
  return '<span class="badge ' + (s.ok ? '' : 'off') + '">' + esc(s.name) + ' ' + ok + '</span>' +
    (s.ok ? '' : '<span class="small muted">' + esc(s.detail || '') + '</span>');
};
function playbackSentence(kind, label, s) {
  const attempts = s.attempts ?? 0;
  const played = s.played ?? 0;
  const failed = s.failed ?? 0;
  const unreported = s.unreported ?? 0;
  return `<article class="item"><h3>${esc(label)}</h3>
    <p>过去 24 小时共点播 <strong>${attempts}</strong> 次，<strong>${played}</strong> 次开始播放，<strong>${failed}</strong> 次播放器报错，<strong>${unreported}</strong> 次结果未知。</p>
    <p class="small muted">开播前切歌/换线（superseded）<strong>${s.superseded ?? 0}</strong> 次${s.p90 != null ? '；开播等待 p90 约 ' + Math.round(s.p90) + ' ms' : ''}。没有设备回报的一律归为「结果未知」，不作猜测。</p>
  </article>`;
}
async function overview() {
  const data = await api('/api/admin/overview');
  const health = data.health?.services || [];
  const playback = data.playback || [];
  return `<div class="panel"><div class="panel-title"><h2>服务连接</h2></div>
    <div class="actions">${health.map(healthLine).join('')}</div>
    <p class="list-note">音乐/影视/阅读/阅读引擎按内部服务名互访；不连通时先看对应容器的日志。</p></div>
  <div class="panel"><div class="panel-title"><h2>播放结果</h2></div>
    ${playback.length ? playback.map((s) => playbackSentence(s.kind, s.kind === 'music' ? '音乐' : '影视', s)).join('') : '<p class="empty">还没有播放统计回报。</p>'}
    <p class="list-note">统计保留 7 天、最多 3 万条；这是真实播放上报，不联网、不猜测。</p></div>`;
}
const accountRow = (u) => `<tr>
  <td>${esc(u.username)}</td>
  <td>${u.isAdmin ? '<span class="badge">机主</span>' : '<span class="badge off">家人</span>'}</td>
  <td>${u.disabled ? '<span class="badge off">已停用</span>' : '<span class="badge">正常</span>'}</td>
  <td>${u.linked ? '已关联音乐' : '<span class="badge warn">未关联</span>'}</td>
  <td>${new Date(u.createdAt).toLocaleDateString('zh-CN')}</td>
  <td class="actions">${u.isAdmin ? '' :
    '<button type="button" class="compact quiet" data-action="password" data-id="' + u.id + '" data-name="' + esc(u.username) + '">改密</button>' +
    '<button type="button" class="compact quiet" data-action="toggle" data-id="' + u.id + '" data-name="' + esc(u.username) + '">' + (u.disabled ? '恢复' : '停用') + '</button>' +
    '<button type="button" class="compact danger" data-action="delete" data-id="' + u.id + '" data-name="' + esc(u.username) + '">删除</button>'}</td>
</tr>`;
async function accountsView() {
  const data = await api('/api/admin/users');
  const s = data.summary || {};
  return `<div class="stats">
      <div class="stat"><strong>${s.total ?? 0}</strong><span>账号总数</span></div>
      <div class="stat"><strong>${s.admins ?? 0}</strong><span>机主</span></div>
      <div class="stat"><strong>${s.disabled ?? 0}</strong><span>已停用</span></div>
      <div class="stat"><strong>${(s.total ?? 0) - (s.disabled ?? 0)}</strong><span>可用</span></div>
    </div>
    <div class="panel"><div class="panel-title"><h2>添加家人账号</h2></div>
      <form id="create" class="inline">
        <label>用户名<input name="username" required pattern="[A-Za-z0-9][A-Za-z0-9_.\\-]{2,39}" minlength="3" maxlength="40" placeholder="如 zhangsan"></label>
        <label>密码<input name="password" type="password" required minlength="8" maxlength="128" placeholder="至少 8 位"></label>
        <button type="submit">添加</button>
      </form>
      <p class="list-note">家人账号用同一用户名密码登录音乐/影视/阅读；音乐线会自动建立同名账号并关联。</p></div>
    <div class="panel"><div class="panel-title"><h2>账号列表</h2></div>
      <div class="table-wrap"><table><thead><tr><th>用户名</th><th>角色</th><th>状态</th><th>音乐</th><th>创建</th><th>操作</th></tr></thead>
      <tbody>${(data.items || []).map(accountRow).join('') || '<tr><td colspan="6" class="empty">暂无账号</td></tr>'}</tbody></table></div></div>`;
}
const sourceBadge = (enabled) => enabled ? '<span class="badge">已启用</span>' : '<span class="badge off">已停用</span>';
async function sourcesView() {
  const data = await api('/api/admin/sources');
  const m = data.music || {};
  const t = data.tv || {};
  const r = data.reader || {};
  const musicHtml = m.error ? '<p class="error">' + esc(m.error) + '</p>' :
    '<div class="table-wrap"><table><thead><tr><th>音源</th><th>状态</th><th>操作</th></tr></thead><tbody>' +
    (m.items || []).map((s) => '<tr><td>' + esc(s.label) + '（' + esc(s.code) + '）</td><td>' + sourceBadge(s.enabled) + '</td><td class="actions"><button type="button" class="compact quiet" data-action="music-toggle" data-code="' + esc(s.code) + '" data-enabled="' + (s.enabled ? '1' : '0') + '">' + (s.enabled ? '停用' : '启用') + '</button></td></tr>').join('') +
    '</tbody></table></div><div class="actions"><button type="button" data-action="music-test">测试全部启用音源</button></div><div id="music-test-result"></div>' +
    '<p class="list-note">内置网易云、酷我和 QQ 解析线路。五个平台可分别测试搜索与取链。自有 LX 脚本放入 data/music-scripts 后，重启 music-native 即可加载。</p>';
  const refresh = t.refresh;
  const tvHtml = t.error ? '<p class="error">' + esc(t.error) + '</p>' :
    (refresh ? '<p class="list-note">自动更新上次检查：' + esc(new Date((refresh.checkedAt || 0) * 1000).toLocaleString('zh-CN')) + '，已验证更新 ' + (refresh.changes ?? 0) + ' 条线路，新地址写入后约一分钟生效。订阅里出现的新源不会自动加入，只维护你已启用的源；验证不过的源保留原地址。</p>' : '<p class="list-note">自动更新还没有运行记录。</p>') +
    '<div class="table-wrap"><table><thead><tr><th>影视源</th><th>状态</th><th>操作</th></tr></thead><tbody>' +
    (t.sources || []).map((s) => '<tr><td>' + esc(s.name) + '</td><td>' + sourceBadge(s.enabled) + '</td><td class="actions"><button type="button" class="compact quiet" data-action="tv-toggle" data-key="' + esc(s.key) + '" data-enabled="' + (s.enabled ? '1' : '0') + '">' + (s.enabled ? '停用' : '启用') + '</button></td></tr>').join('') +
    '</tbody></table></div>';
  const readerHtml = r.error ? '<p class="error">' + esc(r.error) + '</p>' :
    '<form id="reader-import" class="inline"><label>订阅地址<input name="url" type="url" placeholder="https://…/sources.json"></label><button type="submit">从地址导入</button></form>' +
    '<form id="reader-import-text"><label>或粘贴书源 JSON<textarea name="text" rows="3" placeholder="粘贴 Legado 书源 JSON"></textarea></label><button type="submit">导入粘贴内容</button></form>' +
    '<div class="table-wrap"><table><thead><tr><th>书源</th><th>分组</th><th>状态</th><th>操作</th></tr></thead><tbody>' +
    ((r.items || []).map((s) => '<tr><td>' + esc(s.name) + '</td><td>' + esc(s.group || '') + '</td><td>' + sourceBadge(s.enabled) + '</td><td class="actions"><button type="button" class="compact quiet" data-action="reader-toggle" data-id="' + s.id + '" data-enabled="' + (s.enabled ? '1' : '0') + '">' + (s.enabled ? '停用' : '启用') + '</button><button type="button" class="compact quiet" data-action="reader-test" data-id="' + s.id + '">测试</button><button type="button" class="compact danger" data-action="reader-delete" data-id="' + s.id + '" data-name="' + esc(s.name) + '">删除</button></td></tr>').join('') || '<tr><td colspan="4" class="empty">还没有书源，先导入一份。</td></tr>') +
    '</tbody></table></div><div id="reader-test-result"></div>';
  return '<div class="panel"><div class="panel-title"><h2>音乐源</h2></div>' + musicHtml + '</div>' +
    '<div class="panel"><div class="panel-title"><h2>影视源</h2></div>' + tvHtml + '</div>' +
    '<div class="panel"><div class="panel-title"><h2>阅读书源</h2></div>' + readerHtml + '</div>';
}
async function render(view) {
  shell(view);
  const node = byId('view');
  try {
    node.innerHTML = view === 'accounts' ? await accountsView() : view === 'sources' ? await sourcesView() : await overview();
  } catch (error) {
    node.innerHTML = '<p class="error">' + esc(error.message) + '</p>';
  }
}
document.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-view]');
  if (target) { render(target.dataset.view); return; }
  const action = event.target.closest('[data-action]');
  if (!action) return;
  const id = Number(action.dataset.id);
  const name = action.dataset.name;
  try {
    if (action.dataset.action === 'toggle') {
      const row = (await api('/api/admin/users')).items.find((u) => u.id === id);
      if (!confirm('确认' + (row.disabled ? '恢复' : '停用') + '账号「' + name + '」？')) return;
      await api('/api/admin/users/disable', { id, disabled: !row.disabled });
      tell('已更新「' + name + '」');
      render('accounts');
    } else if (action.dataset.action === 'delete') {
      if (!confirm('确认删除账号「' + name + '」？删除后无法恢复。')) return;
      await api('/api/admin/users/delete', { id });
      tell('已删除「' + name + '」');
      render('accounts');
    } else if (action.dataset.action === 'password') {
      const password = prompt('为「' + name + '」设置新密码（至少 8 位）：');
      if (!password) return;
      await api('/api/admin/users/password', { id, password });
      tell('已重置「' + name + '」的密码');
    } else if (action.dataset.action === 'music-toggle') {
      const current = (await api('/api/admin/sources')).music.items || [];
      const code = action.dataset.code;
      const enabled = action.dataset.enabled === '1';
      const sources = current.filter((s) => s.enabled).map((s) => s.code).filter((c) => c !== code);
      if (!enabled) sources.push(code);
      if (!sources.length) { tell('至少保留一个启用音源', true); return; }
      await api('/api/admin/sources/music', { sources });
      tell('音乐源已更新');
      render('sources');
    } else if (action.dataset.action === 'music-test') {
      action.disabled = true;
      const box = byId('music-test-result');
      box.innerHTML = '<p class="muted">正在逐个测试启用音源…</p>';
      const result = await api('/api/admin/sources/music-test', {});
      box.innerHTML = (result.results || []).map((x) => '<p>' + esc(x.source) + '：' + esc(x.note) + '</p>').join('') || '<p class="muted">没有返回结果。</p>';
    } else if (action.dataset.action === 'tv-toggle') {
      await api('/api/admin/sources/tv-toggle', { key: action.dataset.key, enabled: action.dataset.enabled !== '1' });
      tell('影视源已更新');
      render('sources');
    } else if (action.dataset.action === 'reader-toggle') {
      await api('/api/admin/sources/reader-toggle', { id, enabled: action.dataset.enabled !== '1' });
      await render('sources');
    } else if (action.dataset.action === 'reader-test') {
      const box = byId('reader-test-result');
      box.innerHTML = '<p class="muted">正在测试…</p>';
      const result = await api('/api/admin/sources/reader-test', { id });
      box.innerHTML = '<p>' + (result.ok ? '可用：搜到 ' + (result.count ?? 0) + ' 本，用时约 ' + Math.round(result.elapsed || 0) + ' ms。' : '不可用：' + esc(result.error || '没有搜到结果')) + '</p>';
    } else if (action.dataset.action === 'reader-delete') {
      if (!confirm('确认删除书源「' + name + '」？')) return;
      await api('/api/admin/sources/reader-delete', { ids: [id] });
      tell('已删除书源');
      render('sources');
    }
  } catch (error) {
    tell(error.message, true);
  }
});
document.addEventListener('submit', async (event) => {
  const form = event.target.closest('form');
  if (!form) return;
  if (form.id === 'create') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      await api('/api/admin/users/create', data);
      tell('已添加家人账号');
      form.reset();
      render('accounts');
    } catch (error) {
      tell(error.message, true);
    }
  } else if (form.id === 'reader-import' || form.id === 'reader-import-text') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      const result = await api('/api/admin/sources/reader-import', data);
      tell('导入完成：新增 ' + (result.added ?? 0) + '，更新 ' + (result.updated ?? 0) + '，跳过 ' + (result.skipped ?? 0) + '，失败 ' + (result.failed ?? 0));
      render('sources');
    } catch (error) {
      tell(error.message, true);
    }
  }
});
render('overview').catch(() => { main.innerHTML = '<p class="error">暂时连接不上，请刷新页面。</p>'; });
