import type PhotoSwipe from 'photoswipe';
import type { Bounds, PhotoSwipeFiltersMap, PhotoSwipeModule, SlideData } from 'photoswipe';
import PhotoSwipeLightbox from 'photoswipe/lightbox';
import { registerPhotoShare } from './calendar-share.ts';
import { revealPhoto } from './photo-preview.ts';

const galleries = ['#album-gallery', '#day-photos'] as const;
type GallerySelector = (typeof galleries)[number];

interface HeroOrigin {
  index: number;
  image: HTMLImageElement;
}

const instances = new Map<GallerySelector, PhotoSwipeLightbox>();
// 后退触发的异步关闭不能再弹出之后前进的记录。
const cancelledViewers = new WeakSet<PhotoSwipe>();
let heroOrigin: HeroOrigin | null = null;

// 动态导入 PhotoSwipe 期间也要暂停轮播，否则点选照片和打开照片可能不一致。
export function isViewingPhoto() {
  return Boolean(
    globalThis.window?.pswp ||
      instances.get('#album-gallery')?.shouldOpen ||
      instances.get('#day-photos')?.shouldOpen,
  );
}

function inViewport(rect: DOMRectReadOnly) {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.right > 0 &&
    rect.bottom > 0 &&
    rect.left < window.innerWidth &&
    rect.top < window.innerHeight
  );
}

// PhotoSwipe 需要整张照片在视口中的坐标，不能直接使用被 object-fit 裁切后的元素宽度。
function getThumbBounds(
  bounds: Bounds | undefined,
  data: SlideData,
  index: number,
): Bounds | undefined {
  if (!heroOrigin) {
    const thumb = data.element?.querySelector('img');
    return thumb && inViewport(thumb.getBoundingClientRect()) ? bounds : undefined;
  }
  const { image, index: originIndex } = heroOrigin;
  if (index !== originIndex || !image.isConnected || !data.width || !data.height) return;
  const rect = image.getBoundingClientRect();
  if (!inViewport(rect)) return;
  const fit = getComputedStyle(image).objectFit === 'contain' ? Math.min : Math.max;
  const scale = fit(rect.width / data.width, rect.height / data.height);
  const w = data.width * scale;
  return {
    x: rect.left + (rect.width - w) / 2,
    y: rect.top + (rect.height - data.height * scale) / 2,
    w,
  };
}

function createLightbox(gallerySelector: GallerySelector, gallery: HTMLElement) {
  let generation = 0;
  async function loadModule(): Promise<PhotoSwipeModule | undefined> {
    const id = ++generation;
    try {
      return await import('photoswipe');
    } catch {
      if (id !== generation || !lightbox.shouldOpen) return;
      lightbox.shouldOpen = false;
      heroOrigin = null;
      gallery.dispatchEvent(new Event('lightbox:error'));
    }
  }

  const lightbox = new PhotoSwipeLightbox({
    gallery: gallerySelector,
    // 日历可以在动态导入期间切日，避免预加载器继续持有上一组节点。
    preloadFirstSlide: gallerySelector !== '#day-photos',
    children: 'a[data-pswp]',
    // PhotoSwipe 5 的类型只描述成功返回。preload 在使用模块前会先检查 shouldOpen，
    // 取消或失败时不再打开，也不能让其内部的 Promise.all 产生未处理的拒绝。
    pswpModule: loadModule as () => Promise<PhotoSwipeModule>,
    bgOpacity: 0.94,
    showHideAnimationType: 'zoom',
    showAnimationDuration: 320,
    hideAnimationDuration: 260,
    zoomAnimationDuration: 280,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  });

  lightbox.on('keydown', (event) => {
    const target = event.originalEvent.target;
    if (target instanceof Element && target.closest('[data-player].is-open, .calendar-share input'))
      event.preventDefault();
  });

  if (gallerySelector === '#day-photos') {
    lightbox.on('uiRegister', () => {
      if (lightbox.pswp) registerPhotoShare(lightbox.pswp);
    });
    lightbox.on('change', () => {
      if (!lightbox.pswp) return;
      gallery.dispatchEvent(
        new CustomEvent('lightbox:change', { detail: lightbox.pswp.currIndex }),
      );
    });
    lightbox.on('close', () => {
      if (lightbox.pswp && !cancelledViewers.has(lightbox.pswp))
        gallery.dispatchEvent(new Event('lightbox:close'));
    });
    lightbox.on('destroy', () => {
      lightbox.options.dataSource = undefined;
    });
  }

  // getThumbBounds 允许无缩略图时返回 undefined 并淡出，5.x 的过滤器签名遗漏了这个返回值。
  lightbox.addFilter('thumbBounds', getThumbBounds as PhotoSwipeFiltersMap['thumbBounds']);
  lightbox.addFilter('placeholderSrc', (src, content) => {
    if (heroOrigin && content.index === heroOrigin.index) {
      const { image } = heroOrigin;
      if (image.naturalWidth) return image.currentSrc || image.src;
      return image.parentElement?.dataset.thumb || src;
    }
    // 快速打开或连续翻页时，网格可能还没有加载这张缩略图。
    const thumb = content.data.element?.querySelector('img');
    if (thumb?.naturalWidth) return thumb.currentSrc || thumb.src;
    return thumb?.dataset.preview || src;
  });
  lightbox.on('contentAppendImage', ({ content }) => {
    if (
      content.placeholder?.element instanceof HTMLImageElement &&
      content.element instanceof HTMLImageElement
    )
      revealPhoto(content.element);
  });
  lightbox.on('destroy', () => {
    heroOrigin = null;
  });
  lightbox.on('uiRegister', () => {
    lightbox.pswp?.ui?.registerElement({
      name: 'back',
      ariaLabel: '返回相册',
      title: '返回相册',
      order: 9,
      isButton: true,
      html: '<span>← 返回</span>',
      onClick: 'close',
    });
  });

  lightbox.init();
  instances.set(gallerySelector, lightbox);
}

export function initLightbox() {
  for (const selector of galleries) {
    const gallery = document.querySelector<HTMLElement>(selector);
    if (!gallery || gallery.dataset.pswpBound) continue;
    gallery.dataset.pswpBound = '1';
    createLightbox(selector, gallery);
  }
}

export function waitForLightbox(): Promise<void> | undefined {
  const pswp = window.pswp;
  if (!pswp) return;
  if (pswp.isDestroying || cancelledViewers.has(pswp)) {
    return new Promise((resolve) => pswp.on('destroy', () => resolve()));
  }
  if (pswp.opener.isOpening) {
    return new Promise((resolve) => pswp.on('openingAnimationEnd', () => resolve()));
  }
}

export function cancelDayViewer() {
  const lightbox = instances.get('#day-photos');
  if (!lightbox) return;
  lightbox.shouldOpen = false;
  const viewer = lightbox.pswp;
  if (!viewer) {
    lightbox.options.dataSource = undefined;
    return;
  }
  if (viewer.isDestroying || cancelledViewers.has(viewer)) return;
  cancelledViewers.add(viewer);
  if (viewer.opener.isOpening) {
    viewer.on('openingAnimationEnd', () => queueMicrotask(() => viewer.close()));
  } else viewer.close();
}

export function restoreDayViewer(index: number) {
  instances.get('#day-photos')?.loadAndOpen(index);
}

export function teardownLightbox() {
  for (const lightbox of instances.values()) {
    const viewer = lightbox.pswp;
    if (viewer) {
      viewer.options.returnFocus = false;
      // 动态模块可能刚好在路由准备完成和 DOM 交换之间打开。
      if (viewer.opener.isOpening) {
        viewer.on('openingAnimationEnd', () => queueMicrotask(() => viewer.destroy()));
      }
    }
    lightbox.destroy();
  }
  instances.clear();
  heroOrigin = null;
}

/** 从首屏大图打开照片，共用网格顺序，缩放起点取实际点击的轮播图。 */
export function openLightboxAt(
  gallerySelector: GallerySelector,
  index: number,
  image: HTMLImageElement | null,
) {
  initLightbox();
  const lightbox = instances.get(gallerySelector);
  if (!lightbox || !image || isViewingPhoto()) return false;
  heroOrigin = { index, image };
  if (lightbox.loadAndOpen(index)) return true;
  heroOrigin = null;
  return false;
}
