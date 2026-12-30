import { photoPreloadMode } from './photo-preload.ts';

// 缓存命中时保持已绘制的清晰图。等 load 之后再 decode，避免唤醒远处的懒加载图片。
export function revealPhoto(img: HTMLImageElement) {
  if (img.complete && img.naturalWidth) return;
  if (img.classList.contains('is-loading')) return;
  img.classList.add('is-loading');
  img.addEventListener(
    'load',
    async () => {
      try {
        await img.decode();
      } catch {
        // 浏览器切换 srcset 候选或不支持 decode 时，仍可显示成功加载的图片。
      }
      if (img.naturalWidth) img.classList.remove('is-loading');
    },
    { once: true },
  );
}

// 轮播的所有幻灯片叠在同一视口内，仅靠 loading="lazy" 会一次下载整组。
export function loadSlide(slide: HTMLElement, priority: 'high' | 'low' = 'high') {
  if (priority === 'low' && photoPreloadMode() !== 'default') return;
  for (const img of slide.querySelectorAll<HTMLImageElement>('img[data-large-src]')) {
    const src = img.dataset.largeSrc || slide.dataset.large;
    if (!src) continue;
    img.fetchPriority = priority;
    if (img.getAttribute('src') === src) continue;
    img.loading = 'eager';
    if (img.dataset.srcset) img.srcset = img.dataset.srcset;
    img.src = src;
    revealPhoto(img);
  }
}

export function preloadSlides(slides: readonly HTMLElement[], index: number, advance: boolean) {
  loadSlide(slides[index]);
  if (advance && slides.length > 1) loadSlide(slides[(index + 1) % slides.length], 'low');
}

// 网格在随机重排后才观察位置，避免浏览器按重排前后两种顺序重复预取。
export function initPhotoPreviews(root: ParentNode, scrollRoot: Element | null = null) {
  const images = root.querySelectorAll<HTMLImageElement>('img[data-preview]');
  if (!images.length) return;
  const previews = photoPreviewObserver(scrollRoot);
  images.forEach(previews.observe);
  return previews.disconnect;
}

export function photoPreviewObserver(scrollRoot: Element | null) {
  const prepare = (img: HTMLImageElement) => {
    if (img.hasAttribute('src') || !img.dataset.src) return;
    if (img.dataset.preview && img.parentElement)
      img.parentElement.style.backgroundImage = `url("${img.dataset.preview}")`;
    if (img.dataset.srcset) img.srcset = img.dataset.srcset;
    img.src = img.dataset.src;
    revealPhoto(img);
  };
  if (!('IntersectionObserver' in window)) return { observe: prepare, disconnect() {} };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || !(entry.target instanceof HTMLImageElement)) continue;
        observer.unobserve(entry.target);
        prepare(entry.target);
      }
    },
    { root: scrollRoot, rootMargin: '400px' },
  );
  return {
    observe: (img: HTMLImageElement) => observer.observe(img),
    disconnect: () => observer.disconnect(),
  };
}
