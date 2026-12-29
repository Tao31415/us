import { isViewingPhoto, openLightboxAt } from './lightbox.ts';
import { preloadSlides } from './photo-preview.ts';
import { setAlbumCover } from './seed-order.ts';

let timer: ReturnType<typeof setInterval> | undefined;
let detach: (() => void) | null = null;

/** 按 DOM（种子）顺序依次播放首屏大图，从当前封面开始 */
export function initAlbumHero() {
  clearInterval(timer);
  detach?.();
  detach = null;

  const root = document.querySelector<HTMLElement>('.detail__hero[data-album-hero]');
  if (!root) return;

  const slides = [...root.querySelectorAll<HTMLElement>('.detail__hero-slide')];
  const slug = root.closest<HTMLElement>('#album-gallery')?.dataset.slug ?? '';
  const captionEl = root.querySelector('[data-hero-caption]');
  const openButton = root.querySelector<HTMLButtonElement>('.detail__open');
  const interval = Number(root.dataset.interval) || 5000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (slides.length === 0) return;

  let current = Math.max(
    0,
    slides.findIndex((s) => s.classList.contains('is-active')),
  );
  let hovered = false;

  function updateText() {
    if (captionEl) captionEl.textContent = slides[current].dataset.caption ?? '';
    openButton?.setAttribute('aria-label', `查看大图，${slides[current].dataset.label}`);
  }

  function show(i: number) {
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

  const tick = () => {
    if (hovered || root.matches(':focus-within') || document.hidden || isViewingPhoto()) return;
    // 浏览下方网格时保持当前封面，不在屏幕外继续下载整本相册的大图。
    if (root.getBoundingClientRect().bottom > 0) show(current + 1);
  };

  function restart() {
    clearInterval(timer);
    preloadSlides(slides, current, !reduced.matches);
    if (slides.length > 1 && !reduced.matches) timer = setInterval(tick, interval);
  }

  const onPointerEnter = () => (hovered = true);
  const onPointerLeave = () => (hovered = false);
  const onVisibility = () => !document.hidden && restart();
  const onReturn = (event: CustomEvent<number>) => {
    if (event.detail !== current) show(event.detail);
  };
  const onClick = () => {
    openLightboxAt(
      '#album-gallery',
      current,
      slides[current].querySelector<HTMLImageElement>('.detail__hero-img'),
    );
  };

  root.addEventListener('pointerenter', onPointerEnter);
  root.addEventListener('pointerleave', onPointerLeave);
  root.addEventListener('lightbox:hero', onReturn);
  openButton?.addEventListener('click', onClick);
  reduced.addEventListener?.('change', restart);
  document.addEventListener('visibilitychange', onVisibility);
  updateText();
  restart();

  detach = () => {
    clearInterval(timer);
    root.removeEventListener('pointerenter', onPointerEnter);
    root.removeEventListener('pointerleave', onPointerLeave);
    root.removeEventListener('lightbox:hero', onReturn);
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
