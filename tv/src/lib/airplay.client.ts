type AirPlayVideo = HTMLVideoElement & {
  webkitShowPlaybackTargetPicker?: () => void;
};

/** Keep the MSE source first, with a real URL Safari can hand to the receiver. */
export function prepareAirPlaySource(video: HTMLVideoElement, url: string, hls = false) {
  if (!/^https?:\/\//i.test(url)) return;
  for (const source of Array.from(video.querySelectorAll('source'))) {
    if (!source.src.startsWith('blob:')) source.remove();
  }
  const source = document.createElement('source');
  source.src = url;
  if (hls) source.type = 'application/vnd.apple.mpegurl';
  else if (/\.mp4(?:[?#]|$)/i.test(url)) source.type = 'video/mp4';
  video.appendChild(source);
  video.dataset.airplaySource = url;
  video.disableRemotePlayback = false;
  video.removeAttribute('disableremoteplayback');
  video.setAttribute('x-webkit-airplay', 'allow');
}

export function openAirPlayPicker(video: AirPlayVideo): boolean {
  if (typeof video.webkitShowPlaybackTargetPicker !== 'function') return false;
  video.disableRemotePlayback = false;
  video.removeAttribute('disableremoteplayback');
  // Must run synchronously inside the click gesture. A discovery event is NOT
  // a permission check: an idle receiver may only be found after opening this.
  video.webkitShowPlaybackTargetPicker();
  return true;
}

export function airPlayControls() {
  if (typeof document === 'undefined' ||
      typeof (document.createElement('video') as AirPlayVideo).webkitShowPlaybackTargetPicker !== 'function') return [];
  return [{
    name: 'pig-airplay', position: 'right' as const, index: 15,
    tooltip: '隔空播放',
    html: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 17H3V4h18v13h-2" stroke-linejoin="round"/><path d="m12 13 7 8H5l7-8Z" fill="currentColor" stroke-linejoin="round"/></svg>',
    mounted(element: HTMLElement) {
      element.setAttribute('role', 'button');
      element.setAttribute('aria-label', '隔空播放');
      element.tabIndex = 0;
      element.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault(); element.click();
        }
      });
    },
    click(this: { video: AirPlayVideo; notice: { show: string | boolean } }) {
      try {
        if (!openAirPlayPicker(this.video)) this.notice.show = '当前浏览器未提供隔空播放功能';
      } catch {
        this.notice.show = '未能打开设备列表，请在系统播放器中重试';
      }
    },
  }];
}
