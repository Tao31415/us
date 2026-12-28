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

  // 每次进入随机顺序：slides 与指示点按同一排列重排 DOM，数组顺序即视觉顺序
  const perm = slideEls.map((_, i) => i);
  for (let i = perm.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const media = slideEls[0]?.parentElement;
  const indicators = dotEls[0]?.parentElement ?? null;
  const slides = perm.map((i) => slideEls[i]);
  const dots = perm.map((i) => dotEls[i]).filter(Boolean);
  perm.forEach((srcIdx) => {
    media?.append(slideEls[srcIdx]);
    if (indicators && dotEls[srcIdx]) indicators.append(dotEls[srcIdx]);
  });

  // 乱序后的首张优先加载，其余懒加载；清晰图加载完成后淡入盖住 LQIP
  slides.forEach((slide, n) => {
    const img = slide.querySelector('.hero-img');
    if (!img) {
      slide.classList.add('is-loaded');
      return;
    }
    if (n === 0) {
      img.loading = 'eager';
      img.decoding = 'sync';
      img.fetchPriority = 'high';
    } else {
      img.loading = 'lazy';
      img.fetchPriority = 'low';
    }
    const markLoaded = () => slide.classList.add('is-loaded');
    if (img.complete && img.naturalWidth > 0) markLoaded();
    else img.addEventListener('load', markLoaded, { once: true });
  });
  const counter = hero.querySelector('[data-current]');
  const subtitleWrap = hero.querySelector('[data-hero-subtitle]');
  const subtitle = subtitleWrap?.querySelector('span > span') ?? null;
  const subtitles = JSON.parse(hero.dataset.subtitles ?? '[]');
  let subtitleIdx = -1;
  const interval = Number(hero.dataset.interval) || 5000;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pad = (n) => String(n).padStart(2, '0');
  let index = 0;
  let paused = false;

  function show(i, isLoop = false, silent = false) {
    index = (i + slides.length) % slides.length;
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
    if (!paused && !document.hidden) show(index + 1, index + 1 >= slides.length);
  }

  function restart() {
    clearInterval(timer);
    if (slides.length > 1 && !reduced) timer = setInterval(tick, interval);
  }

  function onVisibility() {
    if (!document.hidden) restart();
  }

  dots.forEach((dot, i) => {
    dot.addEventListener('click', () => {
      show(i);
      restart();
    });
  });

  hero.addEventListener('pointerenter', () => (paused = true));
  hero.addEventListener('pointerleave', () => (paused = false));
  hero.addEventListener('focusin', () => (paused = true));
  hero.addEventListener('focusout', () => (paused = false));
  document.addEventListener('visibilitychange', onVisibility);

  const onKey = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (hero.getBoundingClientRect().bottom < 0) return;
    show(index + (event.key === 'ArrowRight' ? 1 : -1));
    restart();
  };
  addEventListener('keydown', onKey);
  show(0, false, true);
  restart();

  if (reduced) {
    detach = () => {
      removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    return;
  }

  const copy = hero.querySelector('.hero-copy');
  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      if (copy) {
        const y = window.scrollY;
        const progress = Math.min(y / (hero.offsetHeight || 1), 1);
        copy.style.transform = `translateY(${y * 0.16}px)`;
        copy.style.opacity = String(1 - progress * 0.85);
      }
      ticking = false;
    });
  };
  addEventListener('scroll', onScroll, { passive: true });

  detach = () => {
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
