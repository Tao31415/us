import { waitForLightbox } from './lightbox.js';

const SCROLL_KEY = 'us:home-scroll';
let homeScroll;

function saveHomeScroll(row) {
  homeScroll = { top: window.scrollY, left: row.scrollLeft };
  try {
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify(homeScroll));
  } catch {
    // 禁用存储时，同一次页面会话仍可从内存恢复位置。
  }
}

function readHomeScroll() {
  if (!homeScroll) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(SCROLL_KEY));
      if (Number.isFinite(saved?.top) && Number.isFinite(saved?.left)) homeScroll = saved;
    } catch {
      // 没有可用的历史位置，保留路由器的默认位置。
    }
  }
  return homeScroll;
}

function restoreHomeScroll(row) {
  if (!readHomeScroll()) return;
  row.dataset.returning = '';
  window.scrollTo({ top: homeScroll.top, behavior: 'instant' });
  row.scrollTo({ left: homeScroll.left, behavior: 'instant' });
  // 经「下一个相册」抵达的相册可能原先不在可视区域内。
  const card = row.querySelector('[data-shared-cover]');
  if (!card) return;
  const bounds = card.getBoundingClientRect();
  const area = row.getBoundingClientRect();
  if (bounds.left < area.left - 1 || bounds.right > area.right + 1) {
    row.scrollBy({ left: bounds.left - area.left, behavior: 'instant' });
  }
}

function prepareAlbumTransition(event) {
  const entering = document.querySelector('#album-grid');
  const home = entering ? document : event.newDocument;
  const detail = entering ? event.newDocument : document;
  const gallery = detail.querySelector('#album-gallery');
  if (!gallery || !home.querySelector('#album-grid')) return;

  const card = [...home.querySelectorAll('.album-card')].find(
    (el) => el.dataset.slug === gallery.dataset.slug,
  );
  if (!card || !gallery.querySelector('.detail__hero-media')) return;
  home.querySelector('[data-shared-cover]')?.removeAttribute('data-shared-cover');
  card.dataset.sharedCover = '';
  const source = entering ? card : gallery.querySelector('.detail__hero-media');
  const rect = source.getBoundingClientRect();
  // 从网格深处返回时没有可见的首图，使用页面淡入淡出。
  if (rect.bottom <= 0 || rect.top >= window.innerHeight || window.pswp) return;
  if (!entering && !readHomeScroll()) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  event.direction = entering ? 'album-in' : 'album-out';
}

export function initTransitions() {
  if (window.__transitionsBound) return;
  window.__transitionsBound = true;

  document.addEventListener('astro:before-preparation', (event) => {
    const row = document.querySelector('#album-grid');
    if (row) saveHomeScroll(row);
    if (event.sourceElement?.closest('[data-transition="next"]')) event.direction = 'next';

    const load = event.loader;
    event.loader = async () => {
      await load();
      if (event.signal.aborted || event.defaultPrevented) return;
      // PhotoSwipe 开场期间不接受 close/destroy。只在页面已经就绪时等剩余动画。
      await waitForLightbox();
      if (!event.signal.aborted) prepareAlbumTransition(event);
    };
  });

  // Astro 已在此时完成自身的滚动恢复，浏览器尚未抓取新页面快照。
  document.addEventListener('astro:after-swap', () => {
    const row = document.querySelector('#album-grid');
    if (!row) return;
    restoreHomeScroll(row);
  });
}
