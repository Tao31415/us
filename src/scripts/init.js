import { initAlbumHero, teardownAlbumHero } from './album-hero.js';
import { initCalendarDialog, teardownCalendarDialog } from './calendar-dialog.js';
import { initFilter } from './filter.js';
import { initHeader } from './header.js';
import { initHero, teardownHero } from './hero.js';
import { initLightbox, teardownLightbox } from './lightbox.js';
import { initMusicPlayer } from './music-player.js';
import { randomizeAlbumCovers } from './randomize-album-covers.js';
import { initScrollRow } from './scroll-row.js';
import { shuffleAlbumGallery } from './shuffle-album.js';
import { initTransitions } from './transitions.js';

function initAll() {
  initHeader();
  shuffleAlbumGallery();
  initHero();
  initAlbumHero();
  initFilter();
  initScrollRow();
  initLightbox();
  initCalendarDialog();
  initMusicPlayer();
  initTransitions();
}

document.addEventListener('astro:before-swap', () => {
  teardownHero();
  teardownAlbumHero();
  teardownCalendarDialog();
  teardownLightbox();
});
// 视图切换一换完 DOM 就绑定看图，避免动画期间抢先点击大图时 PhotoSwipe 尚未初始化
document.addEventListener('astro:after-swap', () => {
  randomizeAlbumCovers();
  shuffleAlbumGallery();
  initLightbox();
});
document.addEventListener('astro:page-load', initAll);

// 捕获阶段兜底：点击 data-pswp 链接前先初始化 lightbox，
// 确保由 PhotoSwipe 接管而不是直接跳转 WebP 原图（跳转会卸载页面、打断音乐）
document.addEventListener(
  'click',
  (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const link = target?.closest('a[data-pswp]');
    if (!link) return;
    initLightbox();
    if (!link.closest('[data-pswp-bound]') || window.pswp) event.preventDefault();
  },
  true,
);

randomizeAlbumCovers();
initAll();
