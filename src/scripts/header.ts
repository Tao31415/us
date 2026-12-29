export function initHeader() {
  if (window.__headerBound) return;
  window.__headerBound = true;

  const onScroll = () => {
    const scrolled = window.scrollY > 24;
    document.querySelector<HTMLElement>('#site-header')?.classList.toggle('is-scrolled', scrolled);
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}
