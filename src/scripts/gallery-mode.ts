function visibleArea(scroller: HTMLDialogElement | null) {
  const bounds = scroller?.getBoundingClientRect();
  const top =
    scroller?.querySelector('.day-toolbar')?.getBoundingClientRect().bottom ?? bounds?.top ?? 0;
  const bottom = bounds?.bottom ?? window.innerHeight;
  return { top, bottom, center: (top + bottom) / 2 };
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
