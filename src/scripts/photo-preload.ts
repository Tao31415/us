import type PhotoSwipe from 'photoswipe';

interface Connection {
  saveData?: boolean;
  effectiveType?: string;
}

// 每次准备新请求时读取，避免长时间看图期间沿用过期的网络提示。
export function photoPreloadMode() {
  const { connection } = navigator as Navigator & { connection?: Connection | null };
  const type = connection?.effectiveType;
  if (connection?.saveData || type === 'slow-2g' || type === '2g') return 'current';
  if (type === '3g') return 'next';
  return 'default';
}

export function registerPhotoPreload(viewer: PhotoSwipe) {
  const defaultPreload = viewer.options.preload;

  // [0, 0] 只关闭额外预取。PhotoSwipe 5 仍会为左右两张创建 slide 并设置图片尺寸。
  // 保留可拖动的占位图，等翻到该张才设置大图地址并解码。
  viewer.on('contentLoadImage', (event) => {
    if (
      !event.isLazy &&
      event.content.slide?.isActive === false &&
      photoPreloadMode() !== 'default'
    )
      event.preventDefault();
  });
  viewer.on('appendHeavy', (event) => {
    const { slide } = event;
    if (slide.content.state !== 'idle' || !slide.content.isImageContent()) return;
    if (!slide.isActive) return event.preventDefault();
    slide.content.loadImage(false);
  });

  // 3G 只在当前图成功后沿浏览方向准备一张，直接使用灯箱缓存和已有的相邻节点。
  let previous: number | undefined;
  let forward = true;
  function preloadNext() {
    if (
      viewer.isDestroying ||
      !viewer.opener.isOpen ||
      previous !== viewer.currIndex ||
      viewer.currSlide?.content.state !== 'loaded'
    )
      return;
    const next = viewer.mainScroll.itemHolders[forward ? 2 : 0]?.slide;
    if (next?.content.state !== 'idle' || photoPreloadMode() !== 'next') return;
    if (next.content.element instanceof HTMLImageElement)
      next.content.element.fetchPriority = 'low';
    next.content.loadImage(true);
    next.appendHeavy();
  }

  // 该事件发生在左右节点就位后，覆盖缓存命中和开场前已加载完的首图。
  viewer.on('lazyLoad', () => {
    viewer.options.preload = photoPreloadMode() === 'default' ? defaultPreload : [0, 0];
    if (previous !== undefined && previous !== viewer.currIndex) {
      // 与 PhotoSwipe 的循环翻页一致，跨首尾或跨多张时取较短的方向。
      const diff = viewer.currIndex - previous;
      const total = viewer.getNumItems();
      forward = viewer.canLoop() ? (diff + total) % total <= total / 2 : diff > 0;
    }
    previous = viewer.currIndex;
    preloadNext();
  });
  viewer.on('loadComplete', ({ slide }) => {
    if (slide === viewer.currSlide) preloadNext();
  });
  viewer.on('slideActivate', ({ slide }) => {
    const image = slide.content.element;
    if (image instanceof HTMLImageElement && image.fetchPriority === 'low')
      image.fetchPriority = 'high';
  });
}
