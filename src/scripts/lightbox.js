import PhotoSwipeLightbox from 'photoswipe/lightbox';
import { registerPhotoShare } from './calendar-share.js';
import { revealPhoto } from './photo-preview.js';

const instances = new Map();
// 后退触发的异步关闭不能再弹出之后前进的记录。
const cancelledViewers = new WeakSet();
let heroOrigin = null;

// 动态导入 PhotoSwipe 期间也要暂停轮播，否则点选照片和打开照片可能不一致。
export function isViewingPhoto() {
  return Boolean(
    globalThis.pswp ||
      instances.get('#album-gallery')?.shouldOpen ||
      instances.get('#day-photos')?.shouldOpen,
  );
}

function inViewport(rect) {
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
function getThumbBounds(bounds, data, index) {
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

function createLightbox(gallerySelector) {
  const gallery = document.querySelector(gallerySelector);
  const lightbox = new PhotoSwipeLightbox({
    gallery: gallerySelector,
    // 日历可以在动态导入期间切日，避免预加载器继续持有上一组节点。
    preloadFirstSlide: gallerySelector !== '#day-photos',
    children: 'a[data-pswp]',
    pswpModule: () =>
      import('photoswipe').catch(() => {
        // PhotoSwipe 等动态模块完成后才检查 shouldOpen。拒绝时也要结束等待，
        // 否则轮播和键盘会一直认为仍在看图。
        if (!lightbox.shouldOpen) return;
        lightbox.shouldOpen = false;
        heroOrigin = null;
        gallery.dispatchEvent(new Event('lightbox:error'));
      }),
    bgOpacity: 0.94,
    showHideAnimationType: 'zoom',
    showAnimationDuration: 320,
    hideAnimationDuration: 260,
    zoomAnimationDuration: 280,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  });

  lightbox.on('keydown', (event) => {
    if (event.originalEvent.target.closest?.('[data-player].is-open, .calendar-share input'))
      event.preventDefault();
  });

  if (gallerySelector === '#day-photos') {
    lightbox.on('uiRegister', () => registerPhotoShare(lightbox.pswp));
    lightbox.on('change', () => {
      gallery.dispatchEvent(
        new CustomEvent('lightbox:change', { detail: lightbox.pswp.currIndex }),
      );
    });
    lightbox.on('close', () => {
      if (!cancelledViewers.has(lightbox.pswp)) gallery.dispatchEvent(new Event('lightbox:close'));
    });
    lightbox.on('destroy', () => {
      lightbox.options.dataSource = undefined;
    });
  }

  lightbox.addFilter('thumbBounds', getThumbBounds);
  lightbox.addFilter('placeholderSrc', (src, content) => {
    if (heroOrigin && content.index === heroOrigin.index) {
      const { image } = heroOrigin;
      if (image.naturalWidth) return image.currentSrc || image.src;
      return image.parentElement.dataset.thumb || src;
    }
    // 快速打开或连续翻页时，网格可能还没有加载这张缩略图。
    const thumb = content.data.element?.querySelector('img');
    if (thumb?.naturalWidth) return thumb.currentSrc || thumb.src;
    return thumb?.dataset.preview || src;
  });
  lightbox.on('contentAppendImage', ({ content }) => {
    if (content.placeholder?.element instanceof HTMLImageElement) revealPhoto(content.element);
  });
  lightbox.on('destroy', () => {
    heroOrigin = null;
  });
  lightbox.on('uiRegister', () => {
    lightbox.pswp.ui.registerElement({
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
  for (const selector of ['#album-gallery', '#day-photos']) {
    const gallery = document.querySelector(selector);
    if (!gallery || gallery.dataset.pswpBound) continue;
    gallery.dataset.pswpBound = '1';
    createLightbox(selector);
  }
}

export function waitForLightbox() {
  const pswp = window.pswp;
  if (pswp?.isDestroying || cancelledViewers.has(pswp)) {
    return new Promise((resolve) => pswp.on('destroy', resolve));
  }
  if (pswp?.opener.isOpening) {
    return new Promise((resolve) => pswp.on('openingAnimationEnd', resolve));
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

export function restoreDayViewer(index) {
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
export function openLightboxAt(gallerySelector, index, image) {
  initLightbox();
  const lightbox = instances.get(gallerySelector);
  if (!lightbox || !image || isViewingPhoto()) return false;
  heroOrigin = { index, image };
  if (lightbox.loadAndOpen(index)) return true;
  heroOrigin = null;
  return false;
}
