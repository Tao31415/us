import PhotoSwipeLightbox from 'photoswipe/lightbox';
import { revealPhoto } from './photo-preview.js';

const instances = new Map();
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
  const lightbox = new PhotoSwipeLightbox({
    gallery: gallerySelector,
    children: 'a[data-pswp]',
    pswpModule: () => import('photoswipe'),
    bgOpacity: 0.94,
    showHideAnimationType: 'zoom',
    showAnimationDuration: 320,
    hideAnimationDuration: 260,
    zoomAnimationDuration: 280,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  });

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
  if (pswp?.opener.isOpening) {
    return new Promise((resolve) => pswp.on('openingAnimationEnd', resolve));
  }
  if (pswp?.isDestroying) {
    return new Promise((resolve) => pswp.on('destroy', resolve));
  }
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
