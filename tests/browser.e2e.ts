import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import audioManifest from '../src/data/audio-manifest.json';
import site from '../src/data/site.json';
import { albums } from '../src/lib/albums';
import { photoMedia } from '../src/lib/media';

const dist = join(import.meta.dir, '../dist');
const multiPhotoAlbum = albums.find((item) => item.photos.length > 1);
// Compare calendar results to the manifest, independently of the data embedded in the page.
const dated = albums.flatMap((album) =>
  album.photos.flatMap((photo) => {
    const media = photoMedia(album.slug, photo.file);
    return media?.date ? [{ date: media.date, src: `/us/${media.large}` }] : [];
  }),
);
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (!path.startsWith('/us/') || path.split('/').includes('..'))
      return new Response(null, { status: 404 });
    const file = Bun.file(join(dist, path.slice(4), path.endsWith('/') ? 'index.html' : ''));
    return (await file.exists()) ? new Response(file) : new Response(null, { status: 404 });
  },
});
let browser: Browser;
let page: Page;
let errors: string[];
beforeAll(async () => {
  if (!(await Bun.file(join(dist, 'index.html')).exists()))
    throw new Error('请先运行 bun run build');
  browser = await chromium.launch({
    channel: process.env.TEST_CHROME === '1' ? 'chrome' : undefined,
  });
});
afterAll(async () => {
  await server.stop(true);
  await browser?.close();
});
beforeEach(async () => {
  errors = [];
  page = await browser.newPage({ baseURL: server.url.href, reducedMotion: 'reduce' });
  page.setDefaultTimeout(7000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`${res.status()} ${res.request().resourceType()}`);
  });
  await page.addInitScript(() => {
    localStorage.setItem('us:player-prefs', JSON.stringify({ autoplay: false }));
  });
});
afterEach(async () => {
  await page?.close();
  expect(errors).toEqual([]);
});

async function home() {
  await page.goto('/us/');
  await page.locator('.hero.is-enhanced').waitFor();
}

// 只拦住清晰图，保留真实的占位图请求和浏览器解码、绘制流程。
async function holdPhotos(pattern = /-(?:1600|2800|large|thumb)\.webp$/) {
  const gate = Promise.withResolvers<void>();
  await page.route(pattern, async (route) => {
    await gate.promise;
    await route.continue();
  });
  return gate.resolve;
}

async function checkFade(selectors: string[], release: () => void) {
  for (const selector of selectors) {
    const image = page.locator(selector);
    await image.waitFor();
    expect(await image.evaluate((el) => getComputedStyle(el).opacity)).toBe('0');
  }
  // 每帧取样，避免只检查 CSS 声明或等待固定毫秒数。
  await page.evaluate((selectors) => {
    for (const selector of selectors) {
      const img = document.querySelector<HTMLImageElement>(selector);
      if (!img) throw new Error('缺少待测图片');
      img.addEventListener('transitionend', (event) => {
        if (event.propertyName === 'opacity') img.dataset.fadeDone = '1';
      });
      function sample() {
        if (!img?.isConnected) return;
        const opacity = Number(getComputedStyle(img).opacity);
        if (opacity > 0 && opacity < 1 && img.naturalWidth) img.dataset.faded = '1';
        if (opacity < 1) requestAnimationFrame(sample);
      }
      sample();
    }
  }, selectors);
  release();
  await page.waitForFunction(
    (selectors) =>
      selectors.every((s) => {
        const image = document.querySelector<HTMLImageElement>(s);
        return image?.dataset.fadeDone === '1' && getComputedStyle(image).opacity === '1';
      }),
    selectors,
  );
  for (const selector of selectors) {
    expect(await page.locator(selector).getAttribute('data-faded')).toBe('1');
  }
}

test('慢网首页只取当前和下一张，轮播图与相册封面从各自的预览淡入', async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const release = await holdPhotos();
  const covers = new Set<string>();
  page.on('request', (req) => {
    if (req.url().endsWith('-thumb.webp')) covers.add(req.url());
  });
  await page.goto('/us/', { waitUntil: 'domcontentloaded' });
  await page.locator('.hero.is-enhanced').waitFor();
  const loaded = page.locator('.hero-img[src]');
  expect(await loaded.count()).toBe(Math.min(2, site.hero.slides.length));
  expect(await loaded.first().getAttribute('fetchpriority')).toBe('high');
  if (site.hero.slides.length > 1) {
    expect(await loaded.nth(1).getAttribute('fetchpriority')).toBe('low');
  }
  for (const selector of ['.hero-slide.is-active .hero-placeholder', '.album-card-cover']) {
    expect(
      await page
        .locator(selector)
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundImage),
    ).toContain('-lqip.webp');
  }
  // 模拟其余图片晚于首张返回，Astro 的页面加载事件落在淡入过程中。
  const first = '.hero-slide.is-active .hero-img';
  await page.locator(first).evaluate((img) => {
    img.addEventListener(
      'transitionstart',
      () => document.dispatchEvent(new Event('astro:page-load')),
      { once: true },
    );
  });
  await checkFade([first, '.album-card:first-child img'], release);
  expect(covers.size).toBeLessThanOrEqual(albums.length);
});

const bigAlbum = albums.find((album) => album.photos.length >= 30);
test.skipIf(!bigAlbum)('慢网相册首图和网格淡入，远处的照片滚动到附近才加载', async () => {
  if (!bigAlbum) throw new Error('缺少大相册');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const release = await holdPhotos();
  const previews = new Set<string>();
  page.on('request', (req) => {
    if (req.url().endsWith('-lqip.webp')) previews.add(req.url());
  });
  await page.goto(`/us/albums/${bigAlbum.slug}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('.detail__item img[src]').first().waitFor();
  const hero = '.detail__hero-slide.is-active';
  expect(await page.locator('.detail__hero-img[src]').count()).toBe(2);
  expect(
    await page.locator(hero).evaluate((el) => getComputedStyle(el, '::before').backgroundImage),
  ).toContain('-lqip.webp');
  expect(previews.size).toBeLessThan(bigAlbum.photos.length / 2);
  const last = page.locator('.detail__item img').last();
  expect(await last.getAttribute('src')).toBeNull();
  const height = await last.evaluate((img) => img.clientHeight);
  expect(height).toBeGreaterThan(0);
  await checkFade(
    [`${hero} .detail__hero-img`, '.detail__item:nth-child(1 of .detail__item) img'],
    release,
  );
  await last.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const images = document.querySelectorAll<HTMLImageElement>('.detail__item img');
    return images[images.length - 1].naturalWidth > 0;
  });
  expect(Math.abs((await last.evaluate((img) => img.clientHeight)) - height)).toBeLessThanOrEqual(
    1,
  );
});

test('减少动效时不预取下一张，清晰图下载失败仍显示占位图', async () => {
  await page.route(/\/media\/hero\/.*-(?:1600|2800)\.webp$/, (route) => route.abort());
  await home();
  expect(await page.locator('.hero-img[src]').count()).toBe(1);
  const current = page.locator('.hero-slide.is-active');
  const state = await current.locator('.hero-img').evaluate((img: HTMLImageElement) => ({
    broken: img.complete && !img.naturalWidth,
    opacity: getComputedStyle(img).opacity,
    transition: getComputedStyle(img).transitionDuration,
  }));
  expect(state).toEqual({ broken: true, opacity: '0', transition: '0s' });
  expect(
    await current
      .locator('.hero-placeholder')
      .evaluate((el) => getComputedStyle(el).backgroundImage),
  ).toContain('-lqip.webp');
});

test.skipIf(!dated.length)('慢网日历从占位图淡入，点开后从同一张缩略图过渡到原尺寸', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await home();
  const showThumb = await holdPhotos(/-thumb\.webp$/);
  await page.locator('[data-calendar-open]').click();
  await page.locator('.calendar-day--has').first().click();
  const first = '.day-photo:first-child img';
  await checkFade([first], showThumb);
  const thumb = await page.locator(first).evaluate((img: HTMLImageElement) => img.currentSrc);
  const showLarge = await holdPhotos(/-large\.webp$/);
  await page.locator(first).click();
  await waitForViewer();
  const active = '.pswp__item[aria-hidden="false"]';
  expect(await page.locator(`${active} img.pswp__img--placeholder`).getAttribute('src')).toBe(
    thumb,
  );
  await checkFade([`${active} img.pswp__img:not(.pswp__img--placeholder)`], showLarge);
});

async function play() {
  await page.locator('.player-toggle').click();
  await page.locator('[data-play]').click();
  await page.waitForFunction(() => {
    const audio = document.querySelector('audio');
    return audio && !audio.paused && audio.currentTime > 0.3;
  });
}

test('手动暂停后，首页轮播回到第一张不会重新播放或改写偏好', async () => {
  await home();
  await play();
  await page.locator('[data-play]').click();
  await page.waitForFunction(
    () =>
      document.querySelector('audio')?.paused &&
      JSON.parse(localStorage.getItem('us:player-prefs') || '{}').autoplay === false,
  );
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('hero:loop')));
  expect(await page.evaluate(() => document.querySelector('audio')?.paused)).toBe(true);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('us:player-prefs') || '{}').autoplay),
  ).toBe(false);
});

test('只有一张照片的相册仍能点击大图，打开对应照片并返回', async () => {
  await home();
  const path = await page.locator('.album-card').first().getAttribute('href');
  if (!path) throw new Error('缺少相册入口');
  // 在页面模块启动前把已构建的相册裁成单张，保留与它配对的 PhotoSwipe 入口。
  await page.addInitScript(() => {
    document.addEventListener('readystatechange', () => {
      if (document.readyState !== 'interactive') return;
      const active = document.querySelector<HTMLElement>('.detail__hero-slide.is-active');
      if (!active) return;
      for (const el of document.querySelectorAll<HTMLElement>('#album-gallery [data-photo]')) {
        if (el.dataset.photo !== active.dataset.photo) el.remove();
      }
    });
  });
  await page.goto(path);
  const slide = page.locator('.detail__hero-slide');
  expect(await slide.count()).toBe(1);
  expect(await page.locator('#album-gallery a[data-pswp]').count()).toBe(1);
  const src = await slide.getAttribute('data-large');
  await page.locator('.detail__hero').click();
  await checkLightbox(src);
  await page.keyboard.press('Escape');
  await page.locator('.pswp').waitFor({ state: 'hidden' });
  expect(new URL(page.url()).pathname).toContain('/us/albums/');
});

async function checkLightbox(src: string | null) {
  await page.locator('.pswp--open').waitFor();
  const image = page.locator(
    '.pswp__item[aria-hidden="false"] img.pswp__img:not(.pswp__img--placeholder)',
  );
  await image.waitFor();
  await image.evaluate((img: HTMLImageElement) => img.decode());
  expect(
    await image.evaluate(
      (img: HTMLImageElement, expected) => new URL(img.src).pathname === expected,
      src,
    ),
  ).toBe(true);
}

test('首页封面进入相册、打开看图、返回首页，音乐和封面保持一致', async () => {
  await home();
  await play();
  const first = page.locator('.album-card').first();
  const href = await first.getAttribute('href');
  if (!href) throw new Error('缺少相册链接');
  const photo = new URL(href, page.url()).searchParams.get('photo');
  expect(Boolean(photo)).toBe(true);
  const cover = await first.locator('img').getAttribute('src');
  const audio = await page.locator('audio').elementHandle();
  const start = await page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0);
  await first.click();
  const active = page.locator('#album-gallery[data-pswp-bound] .detail__hero-slide.is-active');
  await active.waitFor();
  expect((await active.getAttribute('data-photo')) === photo).toBe(true);
  const large = await active.getAttribute('data-large');
  await page.locator('.detail__hero').click();
  await checkLightbox(large);
  await page.locator('.player-toggle').click({ trial: true });
  expect(await page.evaluate(() => document.querySelector('audio')?.paused)).toBe(false);
  await page.keyboard.press('Escape');
  await page.locator('.pswp').waitFor({ state: 'hidden' });
  await page.locator('.detail__nav a').first().click();
  await page.locator('.hero.is-enhanced').waitFor();
  expect((await first.getAttribute('href')) === href).toBe(true);
  expect((await first.locator('img').getAttribute('src')) === cover).toBe(true);
  expect(
    await page.evaluate((original) => original === document.querySelector('audio'), audio),
  ).toBe(true);
  expect(
    await page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0),
  ).toBeGreaterThan(start);
});

test.skipIf(site.hero.slides.length < 2)(
  '移动端首页切换指示点及键盘切换时，计数与当前图同步',
  async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await home();
    const dots = page.locator('.hero-dot');
    const current = page.locator('.hero-slide[aria-hidden="false"]');
    const counter = page.locator('[data-current]');
    await dots.nth(1).click();
    expect(await counter.textContent()).toBe('02');
    expect(await dots.nth(1).getAttribute('aria-current')).toBe('true');
    expect(await current.getAttribute('data-index')).toBe(
      await dots.nth(1).getAttribute('data-index'),
    );
    await page.keyboard.press('ArrowLeft');
    expect(await counter.textContent()).toBe('01');
    expect(await dots.first().getAttribute('aria-current')).toBe('true');
    await page.keyboard.press('ArrowLeft');
    expect(Number(await counter.textContent())).toBe(await dots.count());
  },
);

test.skipIf(!dated.length)('移动端日历切月后能查看当天全部照片、打开大图并返回日历', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await home();
  await page.locator('[data-calendar-open]').click();
  const calendar = page.locator('#calendar-dialog[open]');
  const month = calendar.locator('#calendar-month-title');
  const initial = await month.textContent();
  await calendar.locator('[data-month-next]').click();
  expect(await month.textContent()).not.toBe(initial);
  await calendar.locator('[data-month-prev]').click();
  expect(await month.textContent()).toBe(initial);
  const latest = dated
    .map((p) => p.date)
    .sort()
    .at(-1);
  const expected = dated.filter((p) => p.date === latest).map((p) => p.src);
  expect(expected.length).toBeGreaterThan(0);
  await calendar.locator(`.calendar-day--has[data-date="${latest}"]`).click();
  const day = page.locator('#day-dialog[open]');
  const links = day.locator('a[data-pswp]');
  const actual = await links.evaluateAll((nodes) => nodes.map((link) => link.getAttribute('href')));
  expect(actual).toHaveLength(expected.length);
  expect(actual.every((src, i) => src === expected[i])).toBe(true);
  await links.first().click();
  await checkLightbox(expected[0]);
  await page.keyboard.press('Escape');
  await page.locator('.pswp').waitFor({ state: 'hidden' });
  await day.locator('[data-open-calendar]').click();
  await calendar.waitFor();
  await page.keyboard.press('Escape');
  await calendar.waitFor({ state: 'hidden' });
});

test('存储不可用时用户暂停音乐的选择仍在本页生效', async () => {
  await home();
  await play();
  await page.evaluate(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
  });
  await page.locator('[data-play]').click();
  await page.waitForFunction(() => document.querySelector('audio')?.paused);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('hero:loop')));
  expect(await page.evaluate(() => document.querySelector('audio')?.paused)).toBe(true);
});

test.skipIf(!multiPhotoAlbum)('正常动画模式下相册按时切换，悬停暂停，指针离开后继续', async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  const album = multiPhotoAlbum;
  if (!album) throw new Error('需要至少一本多张照片的相册');
  await page.goto(`/us/albums/${album.slug}/?photo=missing-test-image`);
  const hero = page.locator('.detail__hero');
  const active = hero.locator('.detail__hero-slide.is-active');
  const interval = Number(await hero.getAttribute('data-interval'));
  const first = await active.getAttribute('data-photo');
  expect(album.photos.some((p) => p.file === first)).toBe(true);
  await hero.hover();
  await page.clock.fastForward(interval);
  expect((await active.getAttribute('data-photo')) === first).toBe(true);
  await page.locator('.detail__nav a').first().hover();
  await page.clock.fastForward(interval);
  expect((await active.getAttribute('data-photo')) === first).toBe(false);
  expect(await active.getAttribute('aria-hidden')).toBe('false');
  await active.locator('img.detail__hero-img').evaluate((img: HTMLImageElement) => img.decode());
  const beforeScroll = await active.getAttribute('data-photo');
  await page.evaluate(() =>
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }),
  );
  if (await hero.evaluate((el) => el.getBoundingClientRect().bottom <= 0)) {
    await page.clock.fastForward(interval);
    expect(await active.getAttribute('data-photo')).toBe(beforeScroll);
  }
});

test.skipIf(audioManifest.tracks.length < 2)(
  '切换到下一首后更新曲目，进度条支持键盘前进',
  async () => {
    await home();
    await play();
    const tracks = page.locator('.player-track');
    const second = tracks.nth(1);
    const selected = await second.getAttribute('data-src');
    await page.locator('[data-next]').click();
    await page.waitForFunction((src) => {
      const audio = document.querySelector('audio');
      return audio && audio.getAttribute('src') === src && !audio.paused && audio.currentTime > 0;
    }, selected);
    expect(await second.getAttribute('aria-current')).toBe('true');
    expect(await tracks.first().getAttribute('aria-current')).toBe('false');
    await page.locator('[data-play]').click();
    const time = () => page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0);
    const start = await time();
    await page.locator('[data-progress]').press('ArrowRight');
    expect(await time()).toBeCloseTo(start + 5, 1);
  },
);

test('日历没有照片的日期显示空状态，关闭后收起遮罩', async () => {
  await home();
  await page.locator('[data-calendar-open]').click();
  await page.locator('[data-month-next]').click();
  await page.locator('button.calendar-day').first().click();
  expect(await page.locator('.day-empty').isVisible()).toBe(true);
  expect(await page.locator('#day-photos a').count()).toBe(0);
  await page.keyboard.press('Escape');
  await page.locator('#day-dialog').waitFor({ state: 'hidden' });
  expect(await page.locator('#day-backdrop').isVisible()).toBe(false);
});

test('标签筛选只显示匹配的卡片，选择全部恢复列表', async () => {
  // 当前相册没有标签。补上独立的小型筛选区，运行页面实际加载的筛选脚本。
  await page.addInitScript(() => {
    document.addEventListener('readystatechange', () => {
      if (document.readyState !== 'interactive') return;
      const fixture = document.createElement('section');
      fixture.innerHTML = `<div data-filter-target="example-grid">
        <button class="filter-btn" data-filter="">全部</button>
        <button class="filter-btn" data-filter="sea">海边</button>
      </div>
      <div id="example-grid"><p data-tags="sea,day">A</p><p data-tags="night">B</p></div>`;
      document.querySelector('main')?.append(fixture);
    });
  });
  await home();
  const controls = page.locator('[data-filter-target="example-grid"] button');
  const cards = page.locator('#example-grid [data-tags]:visible');
  await controls.last().click();
  expect(await controls.last().getAttribute('aria-pressed')).toBe('true');
  expect(await cards.allTextContents()).toEqual(['A']);
  await controls.first().click();
  expect(await cards.allTextContents()).toEqual(['A', 'B']);
});

type ViewerWindow = Window & { pswp?: import('photoswipe').default };

async function waitForViewer() {
  await page.waitForFunction(() => (window as ViewerWindow).pswp?.opener.isOpen);
}

async function waitForTransition() {
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-astro-transition'));
}

test.skipIf(albums.length < 2)(
  '手机横滑进入相册，封面独立缩放，返回快照已恢复两个滚动位置',
  async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await home();
    const last = page.locator('.album-card').last();
    await last.evaluate((el) =>
      el.scrollIntoView({ block: 'center', inline: 'end', behavior: 'instant' }),
    );
    const start = await page.evaluate(() => {
      // 在浏览器创建转场伪元素时取样，不能只验证动画结束后的 DOM。
      document.addEventListener('astro:before-swap', (event) => {
        const { viewTransition } = event as Event & { viewTransition: ViewTransition };
        viewTransition.ready.then(() => {
          const gallery = document.querySelector('#album-gallery');
          const row = document.querySelector('#album-grid');
          const animations = document
            .getAnimations()
            .map((a) => (a.effect as KeyframeEffect).pseudoElement);
          const target = document.querySelector(
            '.detail__hero-media, [data-shared-cover] .album-card-cover',
          );
          const state = {
            shared: target && getComputedStyle(target).viewTransitionName,
            zoom: animations.includes('::view-transition-group(album-cover)'),
            namedSlides: [...document.querySelectorAll('.detail__hero-slide')].filter(
              (s) => getComputedStyle(s).viewTransitionName !== 'none',
            ).length,
            top: scrollY,
            left: row?.scrollLeft,
          };
          document.body.dataset[gallery ? 'arrival' : 'returning'] = JSON.stringify(state);
        });
      });
      return { top: scrollY, left: document.querySelector('#album-grid')?.scrollLeft };
    });
    expect(start.left).toBeGreaterThan(0);
    const original = await last.getAttribute('href');
    await last.click();
    await page.locator('body[data-arrival]').waitFor();
    const arrival = await page.evaluate(() => JSON.parse(document.body.dataset.arrival || '{}'));
    expect(arrival).toMatchObject({ shared: 'album-cover', zoom: true, namedSlides: 0 });
    await waitForTransition();
    const active = page.locator('.detail__hero-slide.is-active');
    expect(await active.getAttribute('data-photo')).toBe(
      new URL(original || '', page.url()).searchParams.get('photo'),
    );
    expect(await active.locator('.detail__hero-img').getAttribute('fetchpriority')).toBe('high');
    await page.locator('.detail__nav a').first().click();
    await page.locator('body[data-returning]').waitFor();
    const returning = await page.evaluate(() =>
      JSON.parse(document.body.dataset.returning || '{}'),
    );
    expect(returning).toMatchObject({ ...start, shared: 'album-cover', zoom: true });
    await waitForTransition();
    expect(await last.evaluate((el) => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    expect(await last.getAttribute('href')).toBe(original);
  },
);

for (const portrait of [false, true]) {
  const album = albums.find((a) =>
    a.photos.some((p) => (photoMedia(a.slug, p.file)?.aspect ?? 1) < 0.9 === portrait),
  );
  const photo = album?.photos.find(
    (p) => (photoMedia(album.slug, p.file)?.aspect ?? 1) < 0.9 === portrait,
  );
  test.skipIf(!album || !photo)(
    `首屏${portrait ? '竖图' : '横图'}使用可见图片的完整边界打开和关闭`,
    async () => {
      if (!album || !photo) throw new Error('缺少测试图片');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto(`/us/albums/${album.slug}/?photo=${encodeURIComponent(photo.file)}`);
      const hero = page.locator('.detail__hero');
      const image = hero.locator('.is-active .detail__hero-img');
      await image.evaluate((img: HTMLImageElement) => img.decode());
      const preview = await hero.locator('.is-active').evaluate((slide) => {
        const style = getComputedStyle(slide, '::before');
        return {
          size: style.backgroundSize,
          hasThumb: style.backgroundImage.includes('-thumb.webp'),
        };
      });
      expect(preview).toEqual({ size: portrait ? 'contain' : 'cover', hasThumb: true });
      await hero.click();
      await waitForViewer();
      const bounds = await image.evaluate((img: HTMLImageElement) => {
        const viewer = (window as ViewerWindow).pswp;
        if (!viewer) throw new Error('看图未打开');
        const rect = img.getBoundingClientRect();
        const scale = (getComputedStyle(img).objectFit === 'cover' ? Math.max : Math.min)(
          rect.width / img.naturalWidth,
          rect.height / img.naturalHeight,
        );
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        viewer.on('closingAnimationStart', () => {
          document.body.dataset.closedBounds = JSON.stringify(viewer.getThumbBounds() ?? null);
        });
        return {
          actual: viewer.getThumbBounds(),
          expected: { x: rect.left + (rect.width - w) / 2, y: rect.top + (rect.height - h) / 2, w },
          paused: getComputedStyle(img).animationPlayState,
        };
      });
      expect(bounds.actual).toBeDefined();
      for (const key of ['x', 'y', 'w'] as const)
        expect(bounds.actual?.[key]).toBeCloseTo(bounds.expected[key], 1);
      if (!portrait) expect(bounds.paused).toBe('paused');
      await page.keyboard.press('Escape');
      await page.locator('.pswp').waitFor({ state: 'detached' });
      expect(
        await page.evaluate(() => JSON.parse(document.body.dataset.closedBounds || 'null')),
      ).toEqual(bounds.actual);
    },
  );
}

test.skipIf(!multiPhotoAlbum)('看图时停止轮播，切换照片后没有原位缩略图则淡出', async () => {
  if (!multiPhotoAlbum) throw new Error('缺少多图相册');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.goto(`/us/albums/${multiPhotoAlbum.slug}/`);
  const initial = page.locator('.detail__hero-slide.is-active');
  const photo = await initial.getAttribute('data-photo');
  await page.locator('.detail__hero').click();
  await waitForViewer();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => {
    const pswp = (window as ViewerWindow).pswp;
    return (
      pswp &&
      !pswp.mainScroll.isShifted() &&
      pswp.currSlide?.data.element?.dataset.photo !==
        document.querySelector<HTMLElement>('.detail__hero-slide.is-active')?.dataset.photo
    );
  });
  expect(
    await page.evaluate(() => (window as ViewerWindow).pswp?.getThumbBounds()),
  ).toBeUndefined();
  const interval = Number(await page.locator('.detail__hero').getAttribute('data-interval'));
  await page.clock.fastForward(interval);
  expect(await initial.getAttribute('data-photo')).toBe(photo);
  await page.locator('.pswp__button--back').click();
  await page.locator('.pswp').waitFor({ state: 'detached' });
  // 关闭按钮下方仍是首图，先移开指针，避免触发原有的悬停暂停。
  await page.locator('.detail__nav a').first().hover();
  await page.clock.fastForward(interval);
  expect(await initial.getAttribute('data-photo')).not.toBe(photo);
});

for (const early of [true, false]) {
  test(`看图${early ? '开场时' : '打开后'}浏览器后退，再次进入能从首图和网格看图`, async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await home();
    const first = page.locator('.album-card').first();
    const enter = async () => {
      await first.click();
      await page.locator('#album-gallery').waitFor();
      await waitForTransition();
      await page.locator('.detail__hero').click();
    };
    await enter();
    if (early) await page.waitForFunction(() => (window as ViewerWindow).pswp?.opener.isOpening);
    else await waitForViewer();
    await page.goBack();
    await page.locator('.hero.is-enhanced').waitFor();
    await waitForTransition();
    expect(await page.evaluate(() => !!(window as ViewerWindow).pswp)).toBe(false);
    await enter();
    await waitForViewer();
    await page.keyboard.press('Escape');
    await page.locator('.pswp').waitFor({ state: 'detached' });
    const thumb = page.locator('.detail__item a').first();
    if (!(await thumb.count())) return;
    const src = await thumb.getAttribute('href');
    await thumb.click();
    await waitForViewer();
    await checkLightbox(src);
    const origin = await page.evaluate(() => (window as ViewerWindow).pswp?.getThumbBounds());
    expect(origin?.y).toBeLessThan(page.viewportSize()?.height ?? 0);
    expect(origin?.w).toBeGreaterThan(0);
  });
}

test('减少动效模式禁止首页、首图和看图工具栏的持续动画', async () => {
  const motion = () =>
    page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a instanceof CSSAnimation)
        .map((a) => (a as CSSAnimation).animationName),
    );
  await home();
  expect(await motion()).toEqual([]);
  await page.locator('.album-card').first().click();
  await page.locator('#album-gallery').waitFor();
  await waitForTransition();
  expect(await motion()).toEqual([]);
  await page.locator('.detail__hero').click();
  await waitForViewer();
  expect(await motion()).toEqual([]);
});
