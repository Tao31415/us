import { isViewingPhoto, openLightboxAt } from './lightbox.ts';
import { loadSlide } from './photo-preview.ts';
import { setAlbumCover } from './seed-order.ts';

let timer: ReturnType<typeof setInterval> | undefined;
let detach: (() => void) | null = null;

interface HeroPhoto {
  file: string;
  large: string;
  thumb?: string;
  srcset?: string;
  preview?: string;
  width: number;
  height: number;
  aspect: number;
  caption: string;
  alt: string;
  label: string;
}

function readHeroPhotos(gallery: HTMLElement): HeroPhoto[] {
  return [...gallery.querySelectorAll<HTMLAnchorElement>('#album-photos a[data-pswp]')]
    .map((link) => {
      const image = link.querySelector<HTMLImageElement>('img');
      const width = Number(link.dataset.pswpWidth);
      const height = Number(link.dataset.pswpHeight);
      const file = link.dataset.photo ?? '';
      return {
        file,
        large: link.getAttribute('href') ?? '',
        thumb: image?.dataset.src,
        srcset: image?.dataset.srcset,
        preview: image?.dataset.preview || undefined,
        width,
        height,
        aspect: width > 0 && height > 0 ? width / height : 1,
        caption: link.dataset.caption ?? '',
        alt: image?.alt ?? '',
        label: link.getAttribute('aria-label') ?? '',
      };
    })
    .filter((photo) => photo.file && photo.large && photo.width > 0 && photo.height > 0);
}

function createHeroSlide(photo: HeroPhoto, index: number) {
  const slide = document.createElement('div');
  slide.className = 'detail__hero-slide';
  if (photo.aspect < 0.9) slide.classList.add('detail__hero-slide--portrait');
  slide.dataset.photo = photo.file;
  slide.dataset.index = String(index);
  slide.dataset.aspect = String(photo.aspect);
  if (photo.thumb) slide.dataset.thumb = photo.thumb;
  slide.dataset.large = photo.large;
  if (photo.srcset) slide.dataset.srcset = photo.srcset;
  if (photo.preview) {
    slide.dataset.preview = photo.preview;
    slide.style.setProperty('--preview', `url("${photo.preview}")`);
  }
  slide.dataset.caption = photo.caption;
  slide.dataset.label = photo.label;
  slide.setAttribute('aria-hidden', 'true');

  if (photo.aspect < 0.9) {
    const backdrop = document.createElement('img');
    backdrop.className = 'detail__hero-backdrop';
    backdrop.dataset.largeSrc = photo.large;
    backdrop.width = photo.width;
    backdrop.height = photo.height;
    backdrop.alt = '';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.decoding = 'async';
    slide.append(backdrop);
  }
  const image = document.createElement('img');
  image.className = 'detail__hero-img';
  image.dataset.largeSrc = photo.large;
  image.width = photo.width;
  image.height = photo.height;
  image.alt = photo.alt || photo.caption;
  if (!photo.alt && !photo.caption) image.setAttribute('aria-hidden', 'true');
  image.decoding = 'async';
  slide.append(image);
  return slide;
}

function setHeroSlideState(slide: HTMLElement, active: boolean) {
  slide.classList.toggle('is-active', active);
  slide.setAttribute('aria-hidden', active ? 'false' : 'true');
}

function initLegacyAlbumHero(root: HTMLElement, gallery: HTMLElement) {
  const slides = [...root.querySelectorAll<HTMLElement>('.detail__hero-slide')];
  const slug = gallery.dataset.slug ?? '';
  const captionEl = root.querySelector('[data-hero-caption]');
  const openButton = root.querySelector<HTMLButtonElement>('.detail__open');
  const interval = Number(root.dataset.interval) || 5000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (!slides.length) return;
  let current = Math.max(
    0,
    slides.findIndex((slide) => slide.classList.contains('is-active')),
  );
  let hovered = false;
  const updateText = () => {
    if (captionEl) captionEl.textContent = slides[current].dataset.caption ?? '';
    openButton?.setAttribute('aria-label', `查看大图，${slides[current].dataset.label}`);
  };
  const show = (index: number) => {
    current = (index + slides.length) % slides.length;
    setAlbumCover(slug, slides[current].dataset.photo ?? '');
    slides.forEach((slide, position) => {
      setHeroSlideState(slide, position === current);
    });
    loadSlide(slides[current], 'high');
    if (!reduced.matches && slides.length > 1)
      loadSlide(slides[(current + 1) % slides.length], 'low');
    updateText();
  };
  const tick = () => {
    if (hovered || root.matches(':focus-within') || document.hidden || isViewingPhoto()) return;
    if (root.getBoundingClientRect().bottom > 0) show(current + 1);
  };
  const restart = () => {
    clearInterval(timer);
    show(current);
    if (slides.length > 1 && !reduced.matches) timer = setInterval(tick, interval);
  };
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

/** 按 DOM（种子）顺序依次播放首屏大图，只保留当前、前一张和后一张节点。 */
export function initAlbumHero() {
  clearInterval(timer);
  detach?.();
  detach = null;

  const root = document.querySelector<HTMLElement>('.detail__hero[data-album-hero]');
  if (!root) return;
  const heroRoot = root;

  const gallery = root.closest<HTMLElement>('#album-gallery');
  const slug = gallery?.dataset.slug ?? '';
  const captionEl = root.querySelector('[data-hero-caption]');
  const openButton = root.querySelector<HTMLButtonElement>('.detail__open');
  const interval = Number(root.dataset.interval) || 5000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (!gallery) return;
  const heroGallery = gallery;

  if (
    !heroGallery.querySelector('a[data-pswp-width]') ||
    typeof document.createElement !== 'function'
  ) {
    initLegacyAlbumHero(root, heroGallery);
    return;
  }

  const photos = readHeroPhotos(heroGallery);
  if (!photos.length) return;
  let current = Math.max(
    0,
    photos.findIndex((photo) => photo.file === heroGallery.dataset.heroCover),
  );
  const pool = new Map<number, HTMLElement>();
  let hovered = false;

  function syncPool(index: number, advance: boolean) {
    const wanted = [index, (index - 1 + photos.length) % photos.length];
    if (photos.length > 1) wanted.push((index + 1) % photos.length);
    const wantedSet = new Set(wanted);
    const media = heroRoot.querySelector('.detail__hero-media');
    if (!media) return null;
    for (const photoIndex of wanted) {
      if (pool.has(photoIndex)) continue;
      const slide = createHeroSlide(photos[photoIndex], photoIndex);
      if (
        photoIndex === index &&
        heroGallery.dataset.heroRequested === 'true' &&
        photos[photoIndex].thumb
      )
        slide.style.setProperty('--cover-thumb', `url("${photos[photoIndex].thumb}")`);
      pool.set(photoIndex, slide);
      media.append(slide);
    }
    for (const [photoIndex, slide] of pool) {
      if (!wantedSet.has(photoIndex)) {
        slide.remove();
        pool.delete(photoIndex);
        continue;
      }
      setHeroSlideState(slide, photoIndex === index);
    }
    const active = pool.get(index);
    if (active) loadSlide(active, 'high');
    if (advance && photos.length > 1) {
      const next = pool.get((index + 1) % photos.length);
      if (next) loadSlide(next, 'low');
    }
    return active;
  }

  function updateText() {
    if (captionEl) captionEl.textContent = photos[current].caption;
    openButton?.setAttribute('aria-label', `查看大图，${photos[current].label}`);
  }

  function show(i: number) {
    current = (i + photos.length) % photos.length;
    // 轮播切到新大图时同步全局封面 id，返回首页即用这张作封面。
    setAlbumCover(slug, photos[current].file);
    syncPool(current, !reduced.matches);
    updateText();
  }

  const tick = () => {
    if (hovered || root.matches(':focus-within') || document.hidden || isViewingPhoto()) return;
    // 浏览下方网格时保持当前封面，不在屏幕外继续下载整本相册的大图。
    if (root.getBoundingClientRect().bottom > 0) show(current + 1);
  };

  function restart() {
    clearInterval(timer);
    syncPool(current, !reduced.matches);
    if (photos.length > 1 && !reduced.matches) timer = setInterval(tick, interval);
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
      pool.get(current)?.querySelector<HTMLImageElement>('.detail__hero-img') ?? null,
    );
  };

  root.addEventListener('pointerenter', onPointerEnter);
  root.addEventListener('pointerleave', onPointerLeave);
  root.addEventListener('lightbox:hero', onReturn);
  openButton?.addEventListener('click', onClick);
  reduced.addEventListener?.('change', restart);
  document.addEventListener('visibilitychange', onVisibility);
  // 服务器只保留首图，客户端在这里建立当前、前一张和后一张的有限节点池。
  root.querySelectorAll('.detail__hero-slide').forEach((slide) => {
    slide.remove();
  });
  syncPool(current, !reduced.matches);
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
    pool.clear();
  };
}

export function teardownAlbumHero() {
  clearInterval(timer);
  detach?.();
  detach = null;
}
