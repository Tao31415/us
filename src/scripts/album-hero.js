import { isViewingPhoto, openLightboxAt } from './lightbox.js';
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
  const interval = Number(root.dataset.interval) || 5000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (slides.length === 0) return;

  let current = Math.max(
    0,
    slides.findIndex((s) => s.classList.contains('is-active')),
  );
  let paused = false;

  function preload(slide) {
    const src = slide?.dataset.large;
    if (!src) return;
    for (const img of slide.querySelectorAll('img[data-large-src]')) {
      if (img.getAttribute('src') !== src) img.src = src;
    }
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
    preload(slides[current]);
    if (captionEl) captionEl.textContent = slides[current].dataset.caption ?? '';
    // 提前加载下一张，避免淡入时还是空白
    preload(slides[(current + 1) % slides.length]);
  }

  function tick() {
    if (!paused && !document.hidden && !isViewingPhoto()) show(current + 1);
  }

  function restart() {
    clearInterval(timer);
    if (slides.length > 1 && !reduced.matches) timer = setInterval(tick, interval);
  }

  const onPointerEnter = () => (paused = true);
  const onPointerLeave = () => (paused = false);
  const onFocusIn = () => (paused = true);
  const onFocusOut = () => (paused = false);
  const onVisibility = () => !document.hidden && restart();
  const onClick = (event) => {
    if (event.target instanceof Element && event.target.closest('a, button')) return;
    openLightboxAt('#album-gallery', current, slides[current].querySelector('.detail__hero-img'));
  };

  root.addEventListener('pointerenter', onPointerEnter);
  root.addEventListener('pointerleave', onPointerLeave);
  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('focusout', onFocusOut);
  root.addEventListener('click', onClick);
  reduced.addEventListener?.('change', restart);
  document.addEventListener('visibilitychange', onVisibility);
  if (captionEl) captionEl.textContent = slides[current].dataset.caption ?? '';
  preload(slides[current]);
  preload(slides[(current + 1) % slides.length]);
  restart();

  detach = () => {
    clearInterval(timer);
    root.removeEventListener('pointerenter', onPointerEnter);
    root.removeEventListener('pointerleave', onPointerLeave);
    root.removeEventListener('focusin', onFocusIn);
    root.removeEventListener('focusout', onFocusOut);
    root.removeEventListener('click', onClick);
    reduced.removeEventListener?.('change', restart);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export function teardownAlbumHero() {
  clearInterval(timer);
  detach?.();
  detach = null;
}
