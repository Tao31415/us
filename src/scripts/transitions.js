const BASE = import.meta.env.BASE_URL;
const HOME = BASE.endsWith('/') ? BASE : `${BASE}/`;
const SCROLL_KEY = 'us:home-scroll';
let navigated = false;

export function initTransitions() {
  if (window.__transitionsBound) return;
  window.__transitionsBound = true;

  document.addEventListener('astro:before-preparation', (event) => {
    navigated = true;
    if (event.from.pathname === HOME) {
      sessionStorage.setItem(SCROLL_KEY, String(window.scrollY));
    }
    const source = event.sourceElement;
    if (source instanceof Element && source.closest('[data-transition="next"]')) {
      event.direction = 'next';
    }
  });

  document.addEventListener('astro:page-load', () => {
    if (navigated && location.pathname === HOME) {
      const saved = Number(sessionStorage.getItem(SCROLL_KEY) || 0);
      if (saved > 0) window.scrollTo(0, saved);
    }
    navigated = false;
  });
}
