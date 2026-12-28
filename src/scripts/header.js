export function initHeader() {
  if (window.__headerBound) return;
  window.__headerBound = true;

  const onScroll = () => {
    const scrolled = window.scrollY > 24;
    document.querySelector('#site-header')?.classList.toggle('is-scrolled', scrolled);
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}
