import PhotoSwipeLightbox from 'photoswipe/lightbox';

const instances = new Map();

function createLightbox(gallerySelector) {
  const lightbox = new PhotoSwipeLightbox({
    gallery: gallerySelector,
    children: 'a[data-pswp]',
    pswpModule: () => import('photoswipe'),
    bgOpacity: 0.94,
    showHideAnimationType: 'zoom',
    showAnimationDuration: 420,
    hideAnimationDuration: 420,
    zoomAnimationDuration: 350,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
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

export function teardownLightbox() {
  instances.clear();
}

/** 从相册首屏大图打开对应照片（轮播本身不挂 data-pswp，避免图库重复项） */
export function openLightboxAt(gallerySelector, index) {
  initLightbox();
  const lightbox = instances.get(gallerySelector);
  if (!lightbox) return false;
  lightbox.loadAndOpen(index);
  return true;
}
