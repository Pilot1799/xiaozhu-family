type FullscreenVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitPresentationMode?: string;
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
};
type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element;
  webkitExitFullscreen?: () => void;
};
type Player = {
  video: FullscreenVideo;
  template: { $player: HTMLElement & { webkitRequestFullscreen?: () => void } };
  notice: { show: string | boolean };
};

/** Call in the original tap handler: WebKit requires a live user gesture.
 * Home Screen apps use this same native path; CSS cannot hide iPad's status bar.
 */
export function toggleVideoFullscreen(art: Player, doc: FullscreenDocument = document) {
  const video = art.video;
  const failed = () => { art.notice.show = '请在视频开始播放后再点全屏'; };
  try {
    if (video.webkitPresentationMode === 'fullscreen' && video.webkitSetPresentationMode) {
      video.webkitSetPresentationMode('inline');
      return;
    }
    if (video.webkitDisplayingFullscreen && video.webkitExitFullscreen) {
      video.webkitExitFullscreen();
      return;
    }
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      const exit = doc.exitFullscreen || doc.webkitExitFullscreen;
      Promise.resolve(exit?.call(doc)).catch(failed);
      return;
    }
    // Explicit video presentation avoids the container fullscreen path on iPad.
    // System chrome is still controlled by the OS, not by page CSS.
    if (video.webkitSetPresentationMode && video.webkitSupportsPresentationMode?.('fullscreen')) {
      try { video.webkitSetPresentationMode('fullscreen'); return; } catch { /* Older WebKit uses the API below. */ }
    }
    if (video.webkitEnterFullscreen) {
      try { video.webkitEnterFullscreen(); return; } catch { /* Try the standard API synchronously. */ }
    }
    const player = art.template.$player;
    const enter = player.requestFullscreen || player.webkitRequestFullscreen;
    if (enter) Promise.resolve(enter.call(player)).catch(failed);
    else failed();
  } catch { failed(); }
}

export function videoFullscreenControls() {
  return [{
    name: 'pig-fullscreen', position: 'right' as const, index: 100,
    tooltip: '全屏 / 恢复',
    html: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/></svg>',
    mounted(element: HTMLElement) {
      element.setAttribute('role', 'button');
      element.setAttribute('aria-label', '全屏 / 恢复');
      element.tabIndex = 0;
      element.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault(); element.click();
        }
      });
    },
    click(this: Player) { toggleVideoFullscreen(this); },
  }];
}
