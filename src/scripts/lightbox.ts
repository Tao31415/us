import type PhotoSwipe from 'photoswipe';
import type { Bounds, PhotoSwipeFiltersMap, PhotoSwipeModule, SlideData } from 'photoswipe';
import PhotoSwipeLightbox from 'photoswipe/lightbox';
import { albumHistory } from './album-history.ts';
import { focusAlbumPhoto } from './gallery-mode.ts';
import { registerLightboxControls } from './lightbox-controls.ts';
import { registerPhotoRetry, showOpening } from './lightbox-feedback.ts';
import { registerPhotoPreload } from './photo-preload.ts';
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
// 路由可能在关闭动画结束前开始准备。这里只抑制旧页的焦点恢复，不阻塞路由等待动画。
const departures = new WeakMap<PhotoSwipe, AbortSignal>();
let albumNavigation: ReturnType<typeof albumHistory> | undefined;
let heroOrigin: HeroOrigin | null = null;
// 同一时间只能打开一个灯箱。取消等待不打断浏览器的 import，但会作废这次打开。
let opening:
  | {
      lightbox: PhotoSwipeLightbox;
      controller: AbortController;
      source: HTMLElement | null | undefined;
    }
  | undefined;

function clearOpening() {
  opening?.controller.abort();
  opening = undefined;
}

export function cancelPendingViewer() {
  if (!opening) return;
  opening.lightbox.shouldOpen = false;
  heroOrigin = null;
  clearOpening();
}

export function prepareLightboxNavigation(signal: AbortSignal) {
  cancelPendingViewer();
  if (window.pswp) departures.set(window.pswp, signal);
}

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
  async function loadModule(): Promise<PhotoSwipeModule | undefined> {
    // 同一灯箱连续点选时，PhotoSwipe 自身按请求编号过滤旧模块。
    clearOpening();
    const controller = new AbortController();
    const { signal } = controller;
    const index = lightbox.options.index ?? 0;
    const origin = heroOrigin;
    const link = lightbox.getItemData(index).element;
    const source =
      origin || link?.closest('[hidden]')
        ? gallery.querySelector<HTMLElement>('.detail__open')
        : link;
    opening = { lightbox, controller, source };
    const showFailure = showOpening(signal, () => {
      cancelPendingViewer();
      source?.focus({ preventScroll: true });
      albumNavigation?.close();
      gallery.dispatchEvent(new Event('lightbox:close'));
    });
    try {
      const module = await import('photoswipe');
      if (signal.aborted || !lightbox.shouldOpen) return;
      return module;
    } catch {
      if (signal.aborted || !lightbox.shouldOpen) return;
      lightbox.shouldOpen = false;
      heroOrigin = null;
      source?.focus({ preventScroll: true });
      if (gallerySelector === '#day-photos') {
        clearOpening();
        gallery.dispatchEvent(new CustomEvent('lightbox:error', { detail: index }));
      } else {
        albumNavigation?.close();
        showFailure(() => {
          // 失败后轮播可继续。重试仍打开原照片，只从仍在显示的首图缩放。
          if (origin?.image.closest('.is-active')) heroOrigin = origin;
          lightbox.loadAndOpen(index);
        });
      }
    }
  }

  const lightbox = new PhotoSwipeLightbox({
    gallery: gallerySelector,
    // 灯箱和独立播放器共用焦点范围，开场结束时不能强制把焦点拉回灯箱根节点。
    // 相册和当日照片都按最后一张恢复焦点，避免先滚回打开入口。
    trapFocus: false,
    returnFocus: false,
    // 日历可以在动态导入期间切日，避免预加载器继续持有上一组节点。
    preloadFirstSlide: gallerySelector !== '#day-photos',
    children: 'a[data-pswp]',
    // PhotoSwipe 5 的类型只描述成功返回。preload 在使用模块前会先检查 shouldOpen，
    // 取消或失败时不再打开，也不能让其内部的 Promise.all 产生未处理的拒绝。
    pswpModule: loadModule as () => Promise<PhotoSwipeModule>,
    errorMsg: '大图加载失败',
    close: false,
    zoomTitle: '放大照片',
    arrowPrevTitle: '上一张',
    arrowNextTitle: '下一张',
    bgOpacity: 0.94,
    showHideAnimationType: 'zoom',
    showAnimationDuration: 320,
    hideAnimationDuration: 260,
    zoomAnimationDuration: 280,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  });

  lightbox.on('beforeOpen', () => {
    clearOpening();
    if (!lightbox.pswp) return;
    registerPhotoRetry(lightbox.pswp);
    registerPhotoPreload(lightbox.pswp);
  });
  lightbox.addFilter('clickedIndex', (index) => {
    if (index >= 0) heroOrigin = null;
    return index;
  });

  lightbox.on('uiRegister', () => {
    if (lightbox.pswp) registerLightboxControls(lightbox.pswp, gallerySelector === '#day-photos');
  });

  const grid = gallery.querySelector('#album-photos') ?? gallery;
  lightbox.on('change', () => {
    const viewer = lightbox.pswp;
    if (!viewer || cancelledViewers.has(viewer)) return;
    const file = viewer.currSlide?.data.element?.dataset.photo;
    if (file) albumNavigation?.photo(file, viewer.currIndex === heroOrigin?.index);
    grid.dispatchEvent(new CustomEvent('lightbox:change', { detail: viewer.currIndex }));
  });
  if (gallerySelector === '#day-photos') {
    lightbox.on('close', () => {
      if (lightbox.pswp && !cancelledViewers.has(lightbox.pswp))
        gallery.dispatchEvent(new Event('lightbox:close'));
    });
    lightbox.on('destroy', () => {
      lightbox.options.dataSource = undefined;
    });
  } else {
    lightbox.on('close', () => {
      const viewer = lightbox.pswp;
      if (viewer && !cancelledViewers.has(viewer)) albumNavigation?.close();
    });
    lightbox.on('destroy', () => {
      const viewer = lightbox.pswp;
      const link = viewer?.currSlide?.data.element;
      if (!viewer || !link) return;
      const index = viewer.currIndex;
      const hero = index === heroOrigin?.index || !!link.closest('[hidden]');
      queueMicrotask(() => {
        const departure = departures.get(viewer);
        if (
          !link.isConnected ||
          window.pswp ||
          albumNavigation?.viewing ||
          (departure && !departure.aborted)
        )
          return;
        if (!hero) return focusAlbumPhoto(link, index === viewer.options.index);
        // 初始封面在网格中隐藏，轮播可能早已切到别的照片。
        const root = gallery.querySelector<HTMLElement>('[data-album-hero]');
        const button = root?.querySelector<HTMLButtonElement>('.detail__open');
        if (!root || !button) return;
        root.dispatchEvent(new CustomEvent('lightbox:hero', { detail: index }));
        focusAlbumPhoto(button, index === viewer.options.index);
      });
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

  lightbox.init();
  instances.set(gallerySelector, lightbox);
  if (gallerySelector === '#album-gallery') {
    let revision = 0;
    albumNavigation = albumHistory(
      gallery,
      async (index, hero) => {
        const request = ++revision;
        await waitForLightbox();
        if (request !== revision || !gallery.isConnected || window.pswp) return;
        if (hero) {
          const root = gallery.querySelector<HTMLElement>('[data-album-hero]');
          root?.dispatchEvent(new CustomEvent('lightbox:hero', { detail: index }));
          const image = root?.querySelector<HTMLImageElement>('.is-active .detail__hero-img');
          if (image) heroOrigin = { index, image };
        }
        lightbox.loadAndOpen(index);
      },
      () => {
        revision++;
        // 模块失败也会退回相册。失败提示留在原位，供用户重试。
        if (lightbox.shouldOpen) {
          const source = opening?.source;
          cancelPendingViewer();
          if (source?.isConnected) focusAlbumPhoto(source, true);
        }
        if (lightbox.pswp) cancelViewer(lightbox.pswp);
      },
    );
  }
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
  cancelPendingViewer();
  lightbox.shouldOpen = false;
  const viewer = lightbox.pswp;
  if (!viewer) {
    lightbox.options.dataSource = undefined;
    return;
  }
  cancelViewer(viewer);
}

function cancelViewer(viewer: PhotoSwipe) {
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
  albumNavigation?.destroy();
  albumNavigation = undefined;
  cancelPendingViewer();
  for (const lightbox of instances.values()) {
    const viewer = lightbox.pswp;
    if (viewer) {
      cancelledViewers.add(viewer);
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
  if (!lightbox || !image || window.pswp) return false;
  heroOrigin = { index, image };
  if (lightbox.loadAndOpen(index)) return true;
  heroOrigin = null;
  return false;
}
