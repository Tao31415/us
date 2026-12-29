import { initAlbumHero, teardownAlbumHero } from './album-hero.ts';
import { initCalendarDialog, teardownCalendarDialog } from './calendar-dialog.ts';
import { initFilter } from './filter.ts';
import { initGalleryModes } from './gallery-mode.ts';
import { initHeader } from './header.ts';
import { initHero, teardownHero } from './hero.ts';
import { initLightbox, teardownLightbox } from './lightbox.ts';
import { initMusicPlayer } from './music-player.ts';
import { initPhotoPreviews } from './photo-preview.ts';
import { randomizeAlbumCovers } from './randomize-album-covers.ts';
import { initScrollRow } from './scroll-row.ts';
import { shuffleAlbumGallery } from './shuffle-album.ts';
import { initTransitions } from './transitions.ts';
import { initVideoCoverRetry } from './video-cover-retry.ts';
import { initVideoShare } from './video-share.ts';

let initialized = false;
let stopPreviews: ReturnType<typeof initPhotoPreviews>;

// 历史前进可能在换页后立即打开大图。先排好网格并让轮播能接收首图恢复事件。
function initGalleries() {
  randomizeAlbumCovers();
  shuffleAlbumGallery();
  initAlbumHero();
  initGalleryModes();
  initLightbox();
}

function initAll() {
  // 首次直达会先执行模块，再收到 astro:page-load。重复搬动轮播节点会中断正在进行的淡入。
  if (initialized) return;
  initialized = true;
  initHeader();
  initHero();
  stopPreviews = initPhotoPreviews(document);
  initVideoCoverRetry();
  initVideoShare();
  initFilter();
  initScrollRow();
  initCalendarDialog();
  initMusicPlayer();
  initTransitions();
}

document.addEventListener('astro:before-swap', () => {
  initialized = false;
  stopPreviews?.();
  stopPreviews = undefined;
  teardownHero();
  teardownAlbumHero();
  teardownCalendarDialog();
  teardownLightbox();
});
// 视图切换一换完 DOM 就绑定看图，避免动画期间抢先点击大图时 PhotoSwipe 尚未初始化
document.addEventListener('astro:after-swap', initGalleries);
document.addEventListener('astro:page-load', initAll);

// 捕获阶段兜底：点击 data-pswp 链接前先初始化 lightbox，
// 确保由 PhotoSwipe 接管而不是直接跳转 WebP 原图（跳转会卸载页面、打断音乐）
document.addEventListener(
  'click',
  (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const link = target?.closest<HTMLAnchorElement>('a[data-pswp]');
    if (!link) return;
    initLightbox();
    if (!link.closest('[data-pswp-bound]') || window.pswp) event.preventDefault();
  },
  true,
);

initGalleries();
initAll();
