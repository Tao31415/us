import { isViewingPhoto } from './lightbox.js';
import { preloadSlides } from './photo-preview.js';
import { seededOrder } from './seed-order.js';

let timer;
let detach = null;

export function initHero() {
  clearInterval(timer);
  detach?.();
  detach = null;

  const hero = document.querySelector('.hero');
  if (!hero) return;
  hero.classList.add('is-enhanced');

  const slideEls = [...hero.querySelectorAll('.hero-slide')];
  const dotEls = [...hero.querySelectorAll('.hero-dot')];

  // 由全局种子决定顺序，按稳定 data-index 重排（返回缓存 DOM 时重复执行也得到同一顺序）
  const slideByIdx = new Map(slideEls.map((el) => [Number(el.dataset.index), el]));
  const dotByIdx = new Map(dotEls.map((el) => [Number(el.dataset.index), el]));
  const indices = [...slideByIdx.keys()].sort((a, b) => a - b);
  const perm = seededOrder('hero', indices);
  const media = slideEls[0]?.parentElement;
  const indicators = dotEls[0]?.parentElement ?? null;
  const slides = perm.map((i) => slideByIdx.get(i));
  const dots = perm.map((i) => dotByIdx.get(i)).filter(Boolean);
  for (const i of perm) {
    media?.append(slideByIdx.get(i));
    if (indicators && dotByIdx.get(i)) indicators.append(dotByIdx.get(i));
  }

  if (!slides.length) return;
  const counter = hero.querySelector('[data-current]');
  const subtitleWrap = hero.querySelector('[data-hero-subtitle]');
  const subtitle = subtitleWrap?.querySelector('span > span') ?? null;
  const subtitles = JSON.parse(hero.dataset.subtitles ?? '[]');
  let subtitleIdx = -1;
  const interval = Number(hero.dataset.interval) || 5000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const pad = (n) => String(n).padStart(2, '0');
  let index = 0;
  let paused = false;

  function show(i, isLoop = false, silent = false) {
    index = (i + slides.length) % slides.length;
    preloadSlides(slides, index, !reduced.matches);
    if (isLoop) document.dispatchEvent(new CustomEvent('hero:loop'));
    slides.forEach((slide, n) => {
      slide.classList.toggle('is-active', n === index);
      slide.setAttribute('aria-hidden', n === index ? 'false' : 'true');
    });
    dots.forEach((dot, n) => {
      dot.classList.toggle('is-active', n === index);
      dot.setAttribute('aria-current', n === index ? 'true' : 'false');
    });
    if (counter) counter.textContent = pad(index + 1);
    if (!silent && subtitle && subtitles.length > 1) {
      // 随机换一句，避免连续重复
      let pick = subtitleIdx;
      if (subtitles.length > 1) {
        while (pick === subtitleIdx) pick = Math.floor(Math.random() * subtitles.length);
      }
      subtitleIdx = pick;
      subtitle.textContent = subtitles[pick];
      subtitleWrap.classList.remove('is-show');
      void subtitleWrap.offsetWidth;
      subtitleWrap.classList.add('is-show');
    }
  }

  function tick() {
    if (paused || document.hidden || isViewingPhoto() || document.querySelector('dialog[open]'))
      return;
    if (hero.getBoundingClientRect().bottom > 0) show(index + 1, index + 1 >= slides.length);
  }

  function restart() {
    clearInterval(timer);
    if (slides.length > 1 && !reduced.matches) timer = setInterval(tick, interval);
  }

  function onVisibility() {
    if (!document.hidden) restart();
  }

  dots.forEach((dot, i) => {
    dot.setAttribute('aria-label', `第 ${i + 1} 张背景图`);
    dot.addEventListener('click', () => {
      show(i);
      restart();
    });
  });

  for (const button of hero.querySelectorAll('[data-hero-step]')) {
    button.addEventListener('click', () => {
      show(index + Number(button.dataset.heroStep));
      restart();
    });
  }

  hero.addEventListener('pointerenter', () => (paused = true));
  hero.addEventListener('pointerleave', () => (paused = false));
  hero.addEventListener('focusin', () => (paused = true));
  hero.addEventListener('focusout', () => (paused = false));
  document.addEventListener('visibilitychange', onVisibility);

  const onKey = (event) => {
    if (event.defaultPrevented || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    if (event.target !== document.body && !hero.contains(event.target)) return;
    if (isViewingPhoto() || document.querySelector('dialog[open]')) return;
    if (hero.getBoundingClientRect().bottom < 0) return;
    show(index + (event.key === 'ArrowRight' ? 1 : -1));
    restart();
  };
  addEventListener('keydown', onKey);
  show(0, false, true);
  restart();

  const copy = hero.querySelector('.hero-copy');
  let ticking = false;
  const onScroll = () => {
    if (ticking || reduced.matches) return;
    ticking = true;
    requestAnimationFrame(() => {
      if (copy && !reduced.matches) {
        const y = window.scrollY;
        const progress = Math.min(y / (hero.offsetHeight || 1), 1);
        copy.style.transform = `translateY(${y * 0.16}px)`;
        copy.style.opacity = String(1 - progress * 0.85);
      }
      ticking = false;
    });
  };
  const onMotionChange = () => {
    preloadSlides(slides, index, !reduced.matches);
    restart();
    if (reduced.matches && copy) {
      copy.style.transform = '';
      copy.style.opacity = '';
    } else onScroll();
  };
  reduced.addEventListener('change', onMotionChange);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  detach = () => {
    reduced.removeEventListener('change', onMotionChange);
    removeEventListener('scroll', onScroll);
    removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export function teardownHero() {
  clearInterval(timer);
  detach?.();
  detach = null;
}
