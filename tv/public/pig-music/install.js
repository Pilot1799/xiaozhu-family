// Shared by the music and reading entry points. The browser owns installation.
const byId = id => document.getElementById(id);
const dialog = byId('install-help'), launcher = byId('install-app'), action = byId('install-now');
const message = byId('install-status'), steps = byId('install-steps');
const platforms = [...document.querySelectorAll('[data-install-platform]')];
const appName = document.title;
const mode = matchMedia('(display-mode: standalone)');
let pending = null, busy = false, installed = false;
const ua = navigator.userAgent;
const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const macSafari = /Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR/.test(ua);
const instructions = {
  ios: ['在 Safari 中打开当前页面。', '点“分享”，选择“添加到主屏幕”。', '如有“作为网页 App 打开”，保持开启，再点“添加”。'],
  chrome: ['在 Chrome 中打开当前页面。', '电脑：点地址栏的安装图标；或打开菜单 →“投放、保存和分享”→“将网页安装为应用”。', '安卓：打开菜单 →“添加到主屏幕”或“安装应用”，再确认安装。'],
  mac: ['推荐使用 Safari（macOS 14 或更新版本）。', '点“分享”，或打开“文件”菜单，选择“添加到程序坞”。', 'Mac 上使用 Chrome 时，也可在浏览器菜单中选择“将网页安装为应用”。']
};
function selectPlatform(platform) {
  platforms.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.installPlatform === platform)));
  steps.replaceChildren(...instructions[platform].map(text => { const li = document.createElement('li'); li.textContent = text; return li; }));
}
function sync() {
  launcher.hidden = installed || mode.matches || navigator.standalone === true;
  action.hidden = !pending || launcher.hidden;
  action.disabled = busy;
  action.textContent = busy ? '正在打开安装窗口…' : '安装' + appName;
}
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault(); pending = event; sync();
});
window.addEventListener('appinstalled', () => {
  installed = true; pending = null; sync(); if (dialog.open) dialog.close();
});
if (mode.addEventListener) mode.addEventListener('change', sync);
else mode.addListener(sync);
launcher.onclick = () => { message.textContent = ''; sync(); dialog.showModal(); };
byId('install-close').onclick = () => dialog.close();
platforms.forEach(button => button.onclick = () => selectPlatform(button.dataset.installPlatform));
action.onclick = async () => {
  const prompt = pending;
  if (!prompt || busy) return;
  pending = null; busy = true; sync();
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    message.textContent = choice.outcome === 'accepted' ? '已提交安装，请按浏览器提示完成。' : '已取消安装，仍可继续使用网页。下次可从浏览器菜单安装。';
  } catch {
    message.textContent = '当前浏览器未能打开安装窗口，请按下方步骤从浏览器菜单安装。';
  } finally { busy = false; sync(); }
};
selectPlatform(ios ? 'ios' : macSafari ? 'mac' : 'chrome');
sync();
if ('serviceWorker' in navigator && window.isSecureContext) {
  // A separate narrow worker avoids replacing TV's existing root worker.
  navigator.serviceWorker.register(new URL('./sw.js', import.meta.url), {scope: new URL('./', import.meta.url).pathname, updateViaCache: 'none'}).catch(() => {
    // Manual installation and normal browser use remain available.
  });
}
