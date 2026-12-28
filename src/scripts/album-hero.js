import { openLightboxAt } from './lightbox.js';

let timer = null;
let detach = null;

/** 洗牌袋：一轮内每张恰好出现一次，且不连续重复 */
function makeBag(length) {
  const bag = Array.from({ length }, (_, i) => i);
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag;
}

export function initAlbumHero() {
  clearInterval(timer);
  detach?.();
  detach = null;

  const root = document.querySelector('.detail__hero[data-album-hero]');
  if (!root) return;

  const slides = [...root.querySelectorAll('.detail__hero-slide')];
  const captionEl = root.querySelector('[data-hero-caption]');
  const interval = Number(root.dataset.interval) || 5000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (slides.length < 2) return;

  let current = Math.max(
    0,
    slides.findIndex((s) => s.classList.contains('is-active')),
  );
  let queue = [];
  let lastShown = -1;
  let paused = false;

  function refill() {
    queue = makeBag(slides.length);
    if (queue.length > 1 && queue[queue.length - 1] === lastShown) {
      const j = Math.floor(Math.random() * (queue.length - 1));
      [queue[queue.length - 1], queue[j]] = [queue[j], queue[queue.length - 1]];
    }
  }

  function preload(slide) {
    const src = slide?.dataset.large;
    if (!src) return;
    for (const img of slide.querySelectorAll('img[data-large-src]')) {
      if (img.getAttribute('src') !== src) img.src = src;
    }
  }

  function nextIndex() {
    if (!queue.length) refill();
    const i = queue.pop();
    lastShown = i;
    return i;
  }

  function show(i) {
    current = i;
    slides.forEach((slide, n) => {
      const active = n === i;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    preload(slides[i]);
    if (captionEl) captionEl.textContent = slides[i].dataset.caption ?? '';
    // 提前加载下一张，避免淡入时还是空白
    if (!queue.length) refill();
    preload(slides[queue[queue.length - 1]]);
  }

  function tick() {
    if (!paused && !document.hidden) show(nextIndex());
  }

  function restart() {
    clearInterval(timer);
    if (!reduced) timer = setInterval(tick, interval);
  }

  const onPointerEnter = () => (paused = true);
  const onPointerLeave = () => (paused = false);
  const onFocusIn = () => (paused = true);
  const onFocusOut = () => (paused = false);
  const onVisibility = () => !document.hidden && restart();
  const onClick = (event) => {
    if (event.target instanceof Element && event.target.closest('a, button')) return;
    openLightboxAt('#album-gallery', current);
  };

  root.addEventListener('pointerenter', onPointerEnter);
  root.addEventListener('pointerleave', onPointerLeave);
  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('focusout', onFocusOut);
  root.addEventListener('click', onClick);
  document.addEventListener('visibilitychange', onVisibility);
  preload(slides[current]);
  restart();

  detach = () => {
    clearInterval(timer);
    root.removeEventListener('pointerenter', onPointerEnter);
    root.removeEventListener('pointerleave', onPointerLeave);
    root.removeEventListener('focusin', onFocusIn);
    root.removeEventListener('focusout', onFocusOut);
    root.removeEventListener('click', onClick);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export function teardownAlbumHero() {
  clearInterval(timer);
  detach?.();
  detach = null;
}
