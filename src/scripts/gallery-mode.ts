function visibleArea(scroller: HTMLDialogElement | null) {
  const bounds = scroller?.getBoundingClientRect();
  const top =
    scroller?.querySelector('.day-toolbar')?.getBoundingClientRect().bottom ?? bounds?.top ?? 0;
  const bottom = bounds?.bottom ?? window.innerHeight;
  return { top, bottom, center: (top + bottom) / 2 };
}

// 转屏可能让三栏变成单栏。只跟随仍在浏览的照片，主动滚走后不再拉回。
export function focusAlbumPhoto(target: HTMLElement, samePhoto: boolean) {
  const controller = new AbortController();
  const { signal } = controller;
  const stop = () => controller.abort();
  let width = window.innerWidth;
  let previousTop = 0;
  let previousBottom = 0;
  const reveal = (keepPosition = false) => {
    const rect = target.getBoundingClientRect();
    const nav = document.querySelector('.detail__nav')?.getBoundingClientRect().bottom ?? 0;
    const controls = document.querySelector('[data-gallery-mode="album-photos"]');
    const top = nav + (controls?.getBoundingClientRect().height ?? 0);
    // 记录照片仍与旧视口相交的滚动范围。WebKit 转屏时会主动调整 scrollY。
    previousTop = rect.top + window.scrollY - window.innerHeight;
    previousBottom = rect.bottom + window.scrollY;
    const visible = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, top);
    const available = Math.min(rect.height, window.innerHeight - top);
    // 未翻图时保留打开前的位置。翻到相邻照片时，不能只在屏幕边缘露出一条。
    if (visible <= 0 || (!keepPosition && visible < available * 0.8)) {
      window.scrollBy({
        top: rect.top + rect.height / 2 - (window.innerHeight + top) / 2,
        behavior: 'instant',
      });
    }
  };
  reveal(samePhoto);
  target.focus({ preventScroll: true });
  target.addEventListener('blur', stop, { signal });
  document.addEventListener('astro:before-swap', stop, { signal });
  window.addEventListener(
    'resize',
    () => {
      if (width === window.innerWidth || window.pswp) return;
      // resize 和 scroll 可能在同一帧触发。分栏后页面变短，浏览器会将位置限制到页底。
      const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      if (
        window.scrollY >= previousBottom ||
        (window.scrollY <= previousTop && window.scrollY < max - 1)
      )
        return stop();
      width = window.innerWidth;
      reveal();
    },
    { signal },
  );
}

// 只在切换布局时测量，取当前视口中线附近的一张作为锚点。
function findAnchor(
  grid: HTMLElement,
  scroller: HTMLDialogElement | null,
  lastViewed: HTMLAnchorElement | null,
) {
  const { top, bottom, center } = visibleArea(scroller);
  // 同一行可能有两张照片。优先跟随最近打开且仍在屏幕内的那一张。
  if (lastViewed?.isConnected) {
    const rect = lastViewed.getBoundingClientRect();
    if (rect.bottom > top && rect.top < bottom) return lastViewed;
  }
  if (grid.getBoundingClientRect().top >= top) return null;
  let nearest: HTMLAnchorElement | null = null;
  let distance = Infinity;
  for (const link of grid.querySelectorAll<HTMLAnchorElement>('a[data-pswp]')) {
    const rect = link.getBoundingClientRect();
    if (!rect.height) continue;
    const delta = Math.max(rect.top - center, center - rect.bottom, 0);
    if (delta < distance) {
      nearest = link;
      distance = delta;
      if (delta === 0) break;
    }
  }
  return nearest;
}

export function initGalleryModes() {
  for (const controls of document.querySelectorAll<HTMLElement>('[data-gallery-mode]')) {
    const grid = document.getElementById(controls.dataset.galleryMode ?? '');
    if (!grid) continue;
    const scroller = grid.closest('dialog');
    let lastViewed: HTMLAnchorElement | null = null;
    grid.addEventListener('gallery:clear', () => {
      lastViewed = null;
    });
    grid.addEventListener('lightbox:change', (event) => {
      lastViewed = grid.querySelectorAll<HTMLAnchorElement>('a[data-pswp]').item(event.detail);
    });
    grid.addEventListener('click', (event) => {
      lastViewed =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>('a[data-pswp]')
          : null;
    });
    controls.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLButtonElement>('button[data-view]');
      if (!button?.dataset.view || button.getAttribute('aria-pressed') === 'true') return;
      const anchor = findAnchor(grid, scroller, lastViewed);
      grid.dataset.view = button.dataset.view;
      for (const choice of controls.querySelectorAll('button')) {
        choice.setAttribute('aria-pressed', String(choice === button));
      }
      if (anchor) {
        const rect = anchor.getBoundingClientRect();
        const { center } = visibleArea(scroller);
        (scroller ?? window).scrollBy({
          top: rect.top + rect.height / 2 - center,
          behavior: 'instant',
        });
      }
    });
  }
}
