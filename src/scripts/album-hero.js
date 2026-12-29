import { isViewingPhoto, openLightboxAt } from './lightbox.js';
import { preloadSlides } from './photo-preview.js';
import { setAlbumCover } from './seed-order.js';

let timer = null;
let detach = null;

/** 按 DOM（种子）顺序依次播放首屏大图，从当前封面开始 */
export function initAlbumHero() {
  clearInterval(timer);
  detach?.();
  detach = null;

  const root = document.querySelector('.detail__hero[data-album-hero]');
  if (!root) return;

  const slides = [...root.querySelectorAll('.detail__hero-slide')];
  const slug = root.closest('#album-gallery')?.dataset.slug ?? '';
  const captionEl = root.querySelector('[data-hero-caption]');
  const openButton = root.querySelector('.detail__open');
  const interval = Number(root.dataset.interval) || 5000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (slides.length === 0) return;

  let current = Math.max(
    0,
    slides.findIndex((s) => s.classList.contains('is-active')),
  );
  let paused = false;

  function updateText() {
    if (captionEl) captionEl.textContent = slides[current].dataset.caption ?? '';
    openButton?.setAttribute('aria-label', `查看大图，${slides[current].dataset.label}`);
  }

  function show(i) {
    current = (i + slides.length) % slides.length;
    // 轮播切到新大图时同步全局封面 id，返回首页即用这张作封面
    setAlbumCover(slug, slides[current].dataset.photo ?? '');
    slides.forEach((slide, n) => {
      const active = n === current;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    preloadSlides(slides, current, !reduced.matches);
    updateText();
  }

  function tick() {
    if (paused || document.hidden || isViewingPhoto()) return;
    // 浏览下方网格时保持当前封面，不在屏幕外继续下载整本相册的大图。
    if (root.getBoundingClientRect().bottom > 0) show(current + 1);
  }

  function restart() {
    clearInterval(timer);
    preloadSlides(slides, current, !reduced.matches);
    if (slides.length > 1 && !reduced.matches) timer = setInterval(tick, interval);
  }

  const onPointerEnter = () => (paused = true);
  const onPointerLeave = () => (paused = false);
  const onFocusIn = () => (paused = true);
  const onFocusOut = () => (paused = false);
  const onVisibility = () => !document.hidden && restart();
  const onClick = () => {
    openLightboxAt('#album-gallery', current, slides[current].querySelector('.detail__hero-img'));
  };

  root.addEventListener('pointerenter', onPointerEnter);
  root.addEventListener('pointerleave', onPointerLeave);
  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('focusout', onFocusOut);
  openButton?.addEventListener('click', onClick);
  reduced.addEventListener?.('change', restart);
  document.addEventListener('visibilitychange', onVisibility);
  updateText();
  restart();

  detach = () => {
    clearInterval(timer);
    root.removeEventListener('pointerenter', onPointerEnter);
    root.removeEventListener('pointerleave', onPointerLeave);
    root.removeEventListener('focusin', onFocusIn);
    root.removeEventListener('focusout', onFocusOut);
    openButton?.removeEventListener('click', onClick);
    reduced.removeEventListener?.('change', restart);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export function teardownAlbumHero() {
  clearInterval(timer);
  detach?.();
  detach = null;
}
