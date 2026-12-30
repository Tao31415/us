import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { type Browser, chromium, type Page, type Request, webkit } from 'playwright';
import audioManifest from '../src/data/audio-manifest.json';
import site from '../src/data/site.json';
import { albums } from '../src/lib/albums';
import { photoMedia } from '../src/lib/media';
import { withVideoSite } from './video-fixture';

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
  browser =
    process.env.TEST_WEBKIT === '1'
      ? await webkit.launch()
      : await chromium.launch({ channel: process.env.TEST_CHROME === '1' ? 'chrome' : undefined });
});
afterAll(async () => {
  await server.stop(true);
  await browser?.close();
});
beforeEach(async () => {
  errors = [];
  await openPage();
});
async function openPage(hasTouch = false, prefs: object | null = { autoplay: false }) {
  page = await browser.newPage({
    baseURL: server.url.href,
    reducedMotion: 'reduce',
    hasTouch,
    storageState: {
      cookies: [],
      origins: prefs
        ? [
            {
              origin: server.url.origin,
              localStorage: [{ name: 'us:player-prefs', value: JSON.stringify(prefs) }],
            },
          ]
        : [],
    },
  });
  page.setDefaultTimeout(7000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`${res.status()} ${res.request().resourceType()}`);
  });
}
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
  // PhotoSwipe 在 WebKit 中等解码完成才把大图插入页面。响应被拦截时只能看到缩略图。
  await page.waitForFunction(
    (selectors) =>
      selectors.every((selector) => {
        const img = document.querySelector(selector);
        if (img) return img.getClientRects().length > 0 && getComputedStyle(img).opacity === '0';
        const content = window.pswp?.currSlide?.content;
        const preview = content?.placeholder?.element;
        return (
          content?.isDecoding &&
          preview instanceof HTMLImageElement &&
          preview.isConnected &&
          preview.naturalWidth > 0
        );
      }),
    selectors,
  );
  // 每帧取样，避免只检查 CSS 声明或等待固定毫秒数。
  await page.evaluate((selectors) => {
    for (const selector of selectors) {
      const img = document.querySelector(selector) ?? window.pswp?.currSlide?.content.element;
      if (!(img instanceof HTMLImageElement)) throw new Error('缺少待测图片');
      img.addEventListener('transitionend', (event) => {
        if (event.propertyName === 'opacity') img.dataset.fadeDone = '1';
      });
      const sample = () => {
        if (!img.isConnected) return requestAnimationFrame(sample);
        const opacity = Number(getComputedStyle(img).opacity);
        if (opacity > 0 && opacity < 1 && img.naturalWidth) img.dataset.faded = '1';
        if (opacity < 1) requestAnimationFrame(sample);
      };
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
test.skipIf(!bigAlbum)('大相册只保留三张轮播节点，完整灯箱顺序仍可直达末张', async () => {
  if (!bigAlbum) throw new Error('缺少大相册');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.goto(`/us/albums/${bigAlbum.slug}/`);
  await page.locator('.detail__hero').waitFor();

  const initial = await page.evaluate(() => ({
    slides: document.querySelectorAll('.detail__hero-slide').length,
    images: document.querySelectorAll('.detail__hero img').length,
    links: document.querySelectorAll('#album-photos a[data-pswp]').length,
  }));
  expect(initial).toEqual({ slides: 3, images: expect.any(Number), links: bigAlbum.photos.length });
  expect(initial.images).toBeLessThanOrEqual(6);

  const interval = Number(await page.locator('.detail__hero').getAttribute('data-interval'));
  await page.locator('.detail__nav a').first().hover();
  await page.clock.fastForward(interval);
  const pool = await page.evaluate(() => {
    const slides = [...document.querySelectorAll<HTMLElement>('.detail__hero-slide')];
    const active = slides.find((slide) => slide.classList.contains('is-active'));
    return {
      count: slides.length,
      indices: slides.map((slide) => Number(slide.dataset.index)).sort((a, b) => a - b),
      active: Number(active?.dataset.index),
    };
  });
  expect(pool.count).toBeLessThanOrEqual(3);
  expect(pool.indices).toEqual(
    [pool.active - 1, pool.active, pool.active + 1]
      .map((index) => (index + bigAlbum.photos.length) % bigAlbum.photos.length)
      .sort((a, b) => a - b),
  );

  const visible = page.locator('#album-photos a[data-pswp]:visible').last();
  const lastIndex = await visible.evaluate((link) =>
    [...document.querySelectorAll('#album-photos a[data-pswp]')].indexOf(link),
  );
  await visible.scrollIntoViewIfNeeded();
  await visible.press('Enter');
  await waitForViewer();
  expect(await page.evaluate(() => window.pswp?.currIndex)).toBe(lastIndex);
  await page.locator('.pswp__button--back').click();
});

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
  const last = page.locator('.detail__item:not([hidden]) img').last();
  expect(await last.getAttribute('src')).toBeNull();
  const height = await last.evaluate((img) => img.clientHeight);
  expect(height).toBeGreaterThan(0);
  await checkFade(
    [`${hero} .detail__hero-img`, '.detail__item:nth-child(1 of .detail__item:not([hidden])) img'],
    release,
  );
  await last.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const images = document.querySelectorAll<HTMLImageElement>('.detail__item:not([hidden]) img');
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

// 只拒绝第一次无手势播放，其余请求走真实媒体栈。不同引擎和用户配置的默认策略不同。
async function blockedPlayer() {
  await page.close();
  await openPage(true, null);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const count = Number(this.dataset.attempts ?? 0) + 1;
      this.dataset.attempts = String(count);
      if (count === 1)
        return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
      return play.call(this);
    };
  });
  await home();
  await page.locator('.player-hint').waitFor();
}

async function waitForMusic() {
  await page.waitForFunction(() => {
    const audio = document.querySelector('audio');
    return (
      audio && !audio.paused && audio.currentTime > 0 && audio.closest('[data-state="playing"]')
    );
  });
}

test('音乐 · 受限时键盘、切图和日历不启动音乐，轻触首页背景只恢复一次', async () => {
  await blockedPlayer();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await page.locator('[data-hero-step="1"]').tap();
  await page.locator('[data-calendar-open]').first().tap();
  await page.locator('dialog:modal').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  expect(await page.locator('audio').getAttribute('data-attempts')).toBe('1');
  await page.touchscreen.tap(185, 355);
  await waitForMusic();
  expect(await page.locator('audio').getAttribute('data-attempts')).toBe('2');
  expect(await page.locator('.player-hint').isHidden()).toBe(true);
});

test('音乐 · 首次打开歌单再点播放不会立即暂停或重复请求，切歌也只播放一次', async () => {
  await blockedPlayer();
  await page.locator('.player-toggle').tap();
  expect(await page.locator('audio').getAttribute('data-attempts')).toBe('1');
  await page.locator('[data-play]').tap();
  await waitForMusic();
  expect(await page.locator('audio').getAttribute('data-attempts')).toBe('2');
  await page.locator('[data-next]').tap();
  await waitForMusic();
  expect(await page.locator('audio').getAttribute('data-attempts')).toBe('3');
  await page.evaluate(() => document.querySelector('audio')?.pause());
  await page.locator('[data-state="paused"]').waitFor();
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('us:player-prefs') || '{}').autoplay),
  ).toBe(true);
});

test('音乐 · 音频不可用时显示失败并允许重试原曲', async () => {
  const pattern = '**/audio/*.m4a';
  let requests = 0;
  await page.route(pattern, (route) => {
    requests++;
    return route.abort();
  });
  await home();
  await page.locator('.player-toggle').click();
  await page.locator('[data-play]').click();
  await page.locator('[data-player][data-state="error"]').waitFor();
  expect(await page.locator('[data-status]').textContent()).toContain('失败');
  const src = await page.locator('audio').getAttribute('src');
  expect(requests).toBeGreaterThan(0);
  await page.unroute(pattern);
  await page.locator('[data-play]').click();
  await waitForMusic();
  expect(await page.locator('audio').getAttribute('src')).toBe(src);
  expect(await page.locator('.player-hint').isHidden()).toBe(true);
});

test('音乐 · 暂停缓冲中的歌曲后，迟到的响应不会开启音乐', async () => {
  const gate = Promise.withResolvers<void>();
  await page.route('**/audio/*.m4a', async (route) => {
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto('/us/', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-player][data-bound=true]').waitFor();
    await page.locator('.player-toggle').click();
    await page.locator('[data-play]').click();
    await page.locator('[data-player][data-state="loading"]').waitFor();
    expect(await page.locator('.player.is-playing').count()).toBe(0);
    await page.locator('[data-play]').click();
    await page.locator('[data-state="paused"]').waitFor();
  } finally {
    gate.resolve();
  }
  await page.waitForFunction(() => !!document.querySelector('audio')?.readyState);
  expect(await page.locator('audio').evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);
  expect(await page.locator('.player-hint').isHidden()).toBe(true);
});

test('音乐 · 唱片可直接播放和暂停，状态图标与进度环在减少动效时也能辨认', async () => {
  await blockedPlayer();
  const quick = page.locator('[data-quick]');
  expect(await quick.locator('.player-note').isVisible()).toBe(true);
  await quick.tap();
  await waitForMusic();
  expect(await page.locator('.player-panel').isHidden()).toBe(true);
  expect(await quick.getAttribute('aria-label')).toBe('暂停音乐');
  expect(await quick.locator('.player-wave').isVisible()).toBe(true);
  expect(
    await quick.locator('.player-disc').evaluate((el) => getComputedStyle(el).animationName),
  ).toBe('none');
  await page.evaluate(() => {
    const audio = document.querySelector('audio');
    if (audio) audio.currentTime = audio.duration / 2;
  });
  await page.waitForFunction(
    () =>
      Number(
        document.querySelector<HTMLElement>('[data-player]')?.style.getPropertyValue('--played'),
      ) >= 49,
  );
  await quick.tap();
  await page.locator('[data-state="paused"]').waitFor();
  expect(await quick.locator('.player-resume').isVisible()).toBe(true);
  await page.touchscreen.tap(185, 355);
  expect(await page.locator('audio').evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);
  expect(await page.locator('audio').getAttribute('data-attempts')).toBe('2');
});

test('音乐 · 关闭自动播放后预选进度和刷新都没有音频请求，播放时再从保存位置开始', async () => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/audio/')) requests.push(request.url());
  });
  await home();
  const open = page.locator('.player-toggle');
  const slider = page.locator('[data-progress]');
  await open.click();
  await slider.press('ArrowRight');
  await slider.press('ArrowRight');
  expect(await slider.getAttribute('aria-valuetext')).toStartWith('0:10 / ');
  await page.reload();
  await open.click();
  expect(await slider.getAttribute('aria-valuetext')).toStartWith('0:10 / ');
  expect(await page.locator('audio').getAttribute('src')).toBeNull();
  expect(requests).toEqual([]);
  await page.locator('[data-play]').click();
  await waitForMusic();
  expect(requests.length).toBeGreaterThan(0);
  const audioTime = () => page.locator('audio').evaluate((el: HTMLAudioElement) => el.currentTime);
  expect(await audioTime()).toBeGreaterThanOrEqual(10);
  await slider.press('ArrowRight');
  await page.locator('[data-play]').click();
  const saved = await audioTime();
  await page.reload();
  await page.locator('[data-quick]').click();
  await waitForMusic();
  expect(Math.abs((await audioTime()) - saved)).toBeLessThan(2);
});

test.skipIf(audioManifest.tracks.length < 2)(
  '音乐 · 上一首、下一首和自然结束首尾循环，重开歌单定位到当前曲目',
  async () => {
    await home();
    await page.setViewportSize({ width: 320, height: 568 });
    const open = page.locator('.player-toggle');
    const active = page.locator('.player-track[aria-current="true"]');
    await open.click();
    await page.locator('[data-prev]').click();
    await waitForMusic();
    expect(await active.getAttribute('data-track-id')).toBe(
      audioManifest.tracks[audioManifest.tracks.length - 1].id,
    );
    await page.locator('.player-close').click();
    await open.click();
    expect(
      await active.evaluate((el) => {
        const item = el.getBoundingClientRect();
        const list = el.closest('ul')?.getBoundingClientRect();
        return !!list && item.top >= list.top - 1 && item.bottom <= list.bottom + 1;
      }),
    ).toBe(true);
    await page.locator('[data-next]').click();
    await waitForMusic();
    expect(await active.getAttribute('data-track-id')).toBe(audioManifest.tracks[0].id);
    await page.evaluate(() => {
      const audio = document.querySelector('audio');
      if (audio) audio.currentTime = audio.duration - 0.25;
    });
    await page
      .locator('.player-track[aria-current=true]')
      .and(page.locator('.player-track').nth(1))
      .waitFor();
    await waitForMusic();
    expect(
      await page.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime),
    ).toBeLessThan(3);
    const prefs = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('us:player-prefs') || '{}'),
    );
    expect(prefs.trackId).toBe(audioManifest.tracks[1].id);
    expect(prefs.autoplay).toBe(true);
    expect(prefs.position).toBe(0);
  },
);

test('音乐 · 面板在窄屏和短横屏的操作区域都可直接点按', async () => {
  await blockedPlayer();
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [568, 320],
    [900, 390],
    [901, 390],
    [915, 412],
  ]) {
    await page.setViewportSize({ width, height });
    await page.locator('.player-toggle').tap();
    expect(await page.locator('.player-hint').isHidden()).toBe(true);
    const result = await page.evaluate(() => {
      const selectors = [
        '.player-toggle',
        '.player-close',
        '[data-prev]',
        '[data-play]',
        '[data-next]',
        '[data-progress]',
        '.player-track',
      ];
      return selectors.filter((s) => {
        const el = document.querySelector(s);
        if (!el) return true;
        const b = el.getBoundingClientRect();
        return (
          b.width < 44 ||
          b.height < 44 ||
          b.top < 0 ||
          b.left < 0 ||
          b.right > innerWidth ||
          b.bottom > innerHeight ||
          !el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
        );
      });
    });
    expect(result, [width, height].join('×')).toEqual([]);
    await page.keyboard.press('Escape');
    expect(await page.locator('.player-toggle:focus').count()).toBe(1);
  }
});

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
  expect(await page.locator('.pswp__button--arrow:visible').count()).toBe(0);
  expect(await page.locator('.pswp__counter').innerText()).toBe('1 / 1');
  expect(await page.getByRole('button', { name: '按序号跳转' }).count()).toBe(0);
  await page.keyboard.press('Escape');
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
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
  '首页控件在手机与横屏均可直接切换首尾并进入相册',
  async () => {
    await home();
    const previous = page.getByRole('button', { name: '上一张背景图' });
    const next = page.getByRole('button', { name: '下一张背景图' });
    const current = page.locator('.hero-slide[aria-hidden="false"]');
    const counter = page.locator('[data-current]');
    const jump = page.getByRole('link', { name: '浏览相册' });
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [390, 844],
      [430, 932],
      [568, 320],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height });
      for (const button of [previous, next, jump, page.locator('.player-toggle')]) {
        expect(await button.isVisible()).toBe(true);
        const box = await button.boundingBox();
        expect(box && box.y >= 0 && box.y + box.height <= height).toBe(true);
        expect(
          await button.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          }),
        ).toBe(true);
      }
      expect((await previous.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      expect(
        await page
          .locator('.hero-subtitle')
          .evaluate((el) => el.getBoundingClientRect().right <= innerWidth),
      ).toBe(true);
      await previous.click();
      expect(Number(await counter.textContent())).toBe(site.hero.slides.length);
      await next.click();
      expect(await counter.textContent()).toBe('01');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await jump.click();
    await page.waitForFunction(() => {
      const card = document.querySelector('.album-card');
      return card && card.getBoundingClientRect().bottom <= innerHeight;
    });
    await page.evaluate(() => scrollTo(0, 0));
    await page.setViewportSize({ width: 1440, height: 900 });
    const dots = page.getByRole('group', { name: '背景图切换' }).getByRole('button');
    expect(await dots.count()).toBe(site.hero.slides.length);
    await dots.nth(1).click();
    expect(await counter.textContent()).toBe('02');
    expect(await dots.nth(1).getAttribute('aria-label')).toBe('第 2 张背景图');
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

test.skipIf(site.hero.slides.length < 2)(
  '窄屏与宽横屏的音乐按钮和提示气泡不遮挡切图控件',
  async () => {
    await home();
    // 模拟自动播放被拦截。提示气泡不接收指针事件，只检查点击命中会漏掉视觉遮挡。
    await page.locator('.player-hint').evaluate((el) => el.removeAttribute('hidden'));
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [568, 320],
      [900, 390],
      [901, 390],
      [915, 412],
      [932, 430],
      [1024, 540],
      [1366, 480],
    ]) {
      await page.setViewportSize({ width, height });
      const controls = page.locator('.hero-dot:visible, [data-hero-step]:visible');
      expect(await controls.count()).toBe(width > 900 ? site.hero.slides.length : 2);
      const clear = await controls.evaluateAll((buttons) => {
        const obstacles = [
          ...document.querySelectorAll('.player-quick, .player-toggle, .player-hint'),
        ].map((el) => el.getBoundingClientRect());
        if (obstacles.length !== 3 || obstacles.some((b) => !b.width || !b.height)) return false;
        return buttons.every((button) => {
          const r = button.getBoundingClientRect();
          return (
            r.height >= 44 &&
            r.top >= 0 &&
            r.bottom <= innerHeight &&
            obstacles.every(
              (b) =>
                r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom,
            )
          );
        });
      });
      expect(clear, `${width}×${height}`).toBe(true);
      const subtitleBottom = await page
        .locator('.hero-subtitle')
        .evaluate((el) => el.getBoundingClientRect().bottom);
      expect(subtitleBottom).toBeLessThanOrEqual(
        await page.locator('.stage-bottom').evaluate((el) => el.getBoundingClientRect().top),
      );
      if (width > 900) {
        await controls.last().click();
        expect(Number(await page.locator('[data-current]').textContent())).toBe(
          site.hero.slides.length,
        );
        await controls.first().click();
        expect(await page.locator('[data-current]').textContent()).toBe('01');
      }
    }
  },
);

test.skipIf(!dated.length)('移动端日历切月后能查看当天全部照片、打开大图并返回日历', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await home();
  await page.locator('[data-calendar-open]').click();
  const calendar = page.locator('#calendar-dialog[open]');
  const month = calendar.locator('#calendar-month-title');
  await month.waitFor();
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
  const day = page.locator('#day-dialog[open][aria-busy=false]');
  await day.waitFor();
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

for (const detail of [false, true]) {
  test.skipIf(detail ? !multiPhotoAlbum : site.hero.slides.length < 2)(
    `${detail ? '相册' : '首页'}轮播的悬停和焦点独立暂停，两者都离开后才恢复`,
    async () => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.clock.install();
      if (detail) await page.goto(`/us/albums/${multiPhotoAlbum?.slug}/`);
      else await home();
      const hero = page.locator(detail ? '.detail__hero' : '.hero');
      const inside = hero.locator(detail ? '.detail__open' : '.hero-dot').first();
      const outside = page.locator(detail ? '.detail__nav a' : '[data-calendar-open]').first();
      const active = hero.locator(
        detail ? '.detail__hero-slide.is-active' : '.hero-slide.is-active',
      );
      const slide = () => active.getAttribute(detail ? 'data-photo' : 'data-index');
      const interval = Number(await hero.getAttribute('data-interval'));
      const first = await slide();
      expect(first).toBeTruthy();
      await inside.focus();
      await hero.hover();
      await outside.hover();
      await page.clock.fastForward(interval);
      expect((await slide()) === first, '焦点仍在轮播中').toBe(true);
      await hero.hover();
      await outside.focus();
      await page.clock.fastForward(interval);
      expect((await slide()) === first, '鼠标仍在轮播上').toBe(true);
      await outside.hover();
      await page.clock.fastForward(interval);
      expect((await slide()) === first).toBe(false);
    },
  );
}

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
    const counter = page.locator('[data-current]');
    const frame = await counter.textContent();
    await page.locator('[data-progress]').press('ArrowRight');
    expect(await time()).toBeCloseTo(start + 5, 1);
    expect(await counter.textContent()).toBe(frame);
    await page.keyboard.press('Escape');
    await page.locator('#album-grid').press('ArrowRight');
    expect(await counter.textContent()).toBe(frame);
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

async function waitForViewer() {
  await page.waitForFunction(() => window.pswp?.opener.isOpen);
}

async function turnPhoto(index: number, key = 'ArrowRight') {
  await page.keyboard.press(key);
  await page.waitForFunction(
    (i) => window.pswp?.currIndex === i && !window.pswp.mainScroll.isShifted(),
    index,
  );
}

async function albumFocus() {
  await page.locator('.pswp').waitFor({ state: 'detached' });
  return page.evaluate(() => {
    const focused = document.activeElement ?? document.body;
    const rect = focused.getBoundingClientRect();
    const links = [...document.querySelectorAll('#album-photos a[data-pswp]')];
    return {
      index: focused.matches('.detail__open') ? 'hero' : links.indexOf(focused),
      visible: rect.bottom > 110 && rect.top < innerHeight,
    };
  });
}

async function openAlbumViewer(touch = false, motion = false) {
  if (touch) {
    await page.close();
    await openPage(true);
  }
  if (motion) await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/us/albums/${multiPhotoAlbum?.slug}/`);
  await page.locator('.detail__open').click();
  await waitForViewer();
}

async function checkControls(visible: boolean) {
  await page.waitForFunction(
    (show) => document.querySelector('.pswp')?.classList.contains('pswp--ui-visible') === show,
    visible,
    { timeout: 2000 },
  );
  const bar = page.locator('.pswp__top-bar');
  await bar.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished));
  });
  expect(await bar.evaluate((el) => getComputedStyle(el).opacity)).toBe(visible ? '1' : '0');
  const hit = await page.locator('.pswp__button--back').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  expect(hit).toBe(visible);
  if (!visible) {
    expect(await page.locator('.pswp').getByRole('button').count()).toBe(0);
    expect(
      await page.locator('.pswp__button').evaluateAll((buttons) =>
        buttons.some((button) => {
          (button as HTMLElement).focus();
          return button === document.activeElement;
        }),
      ),
    ).toBe(false);
  }
}

for (const touch of [true, false]) {
  test.skipIf(!multiPhotoAlbum)(
    `沉浸看图 · ${touch ? '触屏' : '鼠标'}单击收放、双击缩放与还原、转屏后找回返回按钮`,
    async () => {
      await openAlbumViewer(touch, touch);
      const press = () => (touch ? page.touchscreen.tap(195, 422) : page.mouse.click(195, 422));
      await checkControls(true);
      await press();
      await checkControls(false);
      for (const zoomed of [true, false]) {
        if (touch) {
          await press();
          await press();
        } else await page.mouse.dblclick(195, 422);
        await page.waitForFunction((expected) => {
          const slide = window.pswp?.currSlide;
          return (
            slide &&
            slide.currZoomLevel > slide.zoomLevels.initial === expected &&
            !window.pswp?.animations.activeAnimations.length
          );
        }, zoomed);
        await checkControls(false);
      }
      await page.setViewportSize({ width: 915, height: 412 });
      await page.waitForFunction(() => window.pswp?.viewportSize.x === innerWidth);
      await checkControls(false);
      // 隐藏后点原按钮的位置应恢复控件，不能误触返回。
      const back = page.locator('.pswp__button--back');
      const { x, y } = await back.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      if (touch) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await checkControls(true);
      await back.click();
      expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
    },
  );
}

test.skipIf(!multiPhotoAlbum)('沉浸看图 · 收起后双指缩放、横滑翻页和下拉关闭', async () => {
  await openAlbumViewer(true);
  const start = await page.evaluate(() => window.pswp?.currIndex ?? -1);
  await page.touchscreen.tap(195, 422);
  await checkControls(false);
  // Playwright 的 touchscreen 只提供轻触。在真实命中位置按帧派发两根手指的指针序列，
  // 由 PhotoSwipe 自行判定缩放、翻页和下拉，不调用它的手势处理函数。
  async function gesture(points: number[][][]) {
    await page.evaluate(async (frames) => {
      const target = document.elementFromPoint(frames[0][0][0], frames[0][0][1]);
      if (!target?.closest('.pswp__container')) throw Error('手势未命中照片');
      const send = (type: string, points: number[][]) => {
        for (const [i, [clientX, clientY]] of points.entries())
          target.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              clientX,
              clientY,
              pointerType: 'touch',
              pointerId: i + 1,
              isPrimary: i === 0,
            }),
          );
      };
      send('pointerdown', frames[0]);
      for (const frame of frames.slice(1)) {
        send('pointermove', frame);
        await new Promise(requestAnimationFrame);
      }
      send('pointerup', frames[frames.length - 1]);
    }, points);
  }
  await gesture(
    [35, 42, 60, 78, 100].map((d) => [
      [195 - d, 422],
      [195 + d, 422],
    ]),
  );
  await page.waitForFunction(() => {
    const slide = window.pswp?.currSlide;
    return (
      slide &&
      slide.currZoomLevel > slide.zoomLevels.initial * 1.5 &&
      !window.pswp?.animations.activeAnimations.length
    );
  });
  await checkControls(false);
  await page.keyboard.press('z');
  await page.waitForFunction(() => !window.pswp?.element?.classList.contains('pswp--zoomed-in'));
  await gesture([342, 306, 245, 165, 94, 40].map((x) => [[x, 422]]));
  await page.waitForFunction(
    (i) => window.pswp?.currIndex === i && !window.pswp.mainScroll.isShifted(),
    (start + 1) % (await page.locator('#album-photos a').count()),
  );
  await checkControls(false);
  await gesture([140, 170, 280, 430, 600, 740].map((y) => [[195, y]]));
  expect((await albumFocus()).visible).toBe(true);
});

test.skipIf(!multiPhotoAlbum)(
  '沉浸看图 · 快速转到播放器不被迟到的单击抢焦点，Tab 离开后收起面板',
  async () => {
    await page.clock.install();
    await openAlbumViewer();
    await page.mouse.click(195, 422);
    const toggle = page.locator('.player-toggle');
    await toggle.click();
    await page.clock.fastForward(500);
    expect(await toggle.evaluate((el) => el.matches(':focus'))).toBe(true);
    await checkControls(true);
    await page.keyboard.press('Shift+Tab');
    expect(await page.locator('.pswp__button--arrow--next:focus').count()).toBe(1);
    expect(await page.locator('.player-panel').isHidden()).toBe(true);
    await toggle.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    expect(await toggle.evaluate((el) => el.matches(':focus'))).toBe(true);
    expect(await page.locator('.player-panel').isHidden()).toBe(true);
  },
);

test.skipIf(!multiPhotoAlbum)(
  '沉浸看图 · 开场结束不抢回已经移到返回按钮或播放器的焦点',
  async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(`/us/albums/${multiPhotoAlbum?.slug}/`);
    for (const player of [false, true]) {
      await page.locator('.detail__open').press('Enter');
      await page.waitForFunction(
        () => window.pswp?.opener.isOpening && !!document.querySelector('.pswp--ui-visible'),
      );
      if (player) await page.locator('.player-toggle').click();
      else await page.keyboard.press('Tab');
      const control = page.locator(player ? '.player-toggle' : '.pswp__button--back');
      expect(await control.evaluate((el) => el.matches(':focus'))).toBe(true);
      await waitForViewer();
      expect(await control.evaluate((el) => el.matches(':focus'))).toBe(true);
      if (player) {
        expect(await page.locator('.player-panel').isVisible()).toBe(true);
        await page.keyboard.press('Escape');
        expect(await page.locator('.player-panel').isVisible()).toBe(false);
      }
      await page.keyboard.press('Escape');
      expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
    }
  },
);

test.skipIf(!multiPhotoAlbum)('沉浸看图 · Tab 恢复工具栏，播放器独立操作后回车退出', async () => {
  await openAlbumViewer();
  await page.mouse.click(195, 422);
  await checkControls(false);
  const top = await page.evaluate(() => scrollY);
  await page.keyboard.press('PageDown');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe(
    'hidden',
  );
  await page.keyboard.press('Tab');
  const back = page.locator('.pswp__button--back');
  expect(await back.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
  await checkControls(true);
  await page.keyboard.press('Shift+Tab');
  expect(await page.locator('.player-toggle:focus').count()).toBe(1);
  await page.keyboard.press('Enter');
  expect(await page.locator('audio').getAttribute('src')).toBeNull();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  expect(await page.locator('[data-prev]:focus').count()).toBe(1);
  await page.keyboard.press('Tab');
  expect(await page.locator('[data-play]:focus').count()).toBe(1);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => (document.querySelector('audio')?.currentTime ?? 0) > 0);
  const before = await page.evaluate(() => window.pswp?.currIndex);
  await page.keyboard.press('Tab');
  expect(await page.locator('[data-next]:focus').count()).toBe(1);
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => window.pswp?.currIndex)).toBe(before);
  expect(await page.evaluate(() => document.querySelector('audio')?.currentTime)).toBeGreaterThan(
    4,
  );
  await page.keyboard.press('Escape');
  expect(await page.locator('.player-panel').isVisible()).toBe(false);
  await page.keyboard.press('Tab');
  expect(await back.evaluate((el) => el.matches(':focus'))).toBe(true);
  expect(await page.evaluate(() => scrollY)).toBe(top);
  await page.keyboard.press('Enter');
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).not.toBe(
    'hidden',
  );
  expect(await page.evaluate(() => document.querySelector('audio')?.paused)).toBe(false);
});

test.skipIf(!multiPhotoAlbum)(
  '沉浸看图 · 打断开场仍显示控件，开场中点返回或按 Esc 不丢失退出操作',
  async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(`/us/albums/${multiPhotoAlbum?.slug}/`);
    const hero = page.locator('.detail__open');
    await hero.click();
    await page.waitForFunction(
      () => window.pswp?.opener.isOpening && window.pswp.animations.activeAnimations.length,
    );
    await page.evaluate(() => {
      // 模拟缩放转场被中断时丢失开场显示标记。
      window.pswp?.element?.classList.remove('pswp--ui-visible');
      window.pswp?.animations.stopAll();
    });
    await waitForViewer();
    await checkControls(true);
    await page.locator('.pswp__button--back').click();
    expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
    for (const key of ['Enter', 'Escape']) {
      await hero.press('Enter');
      await page.waitForFunction(() => window.pswp?.opener.isOpening);
      if (key === 'Enter') await page.keyboard.press('Tab');
      await page.keyboard.press(key);
      expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
    }
  },
);

test.skipIf(!bigAlbum)('相册连续翻图后 Esc 定位到最后一张，再次打开未翻图保持原位', async () => {
  if (!bigAlbum) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/us/albums/${bigAlbum.slug}/`);
  const links = page.locator('#album-photos a[data-pswp]');
  const order = () => links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
  const before = await order();
  // 随机排序后，起点和终点都需要有可见网格入口。
  const start = (await links.nth(1).isVisible()) && (await links.nth(7).isVisible()) ? 1 : 2;
  const end = start + 6;
  await links.nth(start).press('Enter');
  await waitForViewer();
  for (let i = start + 1; i <= end; i++) await turnPhoto(i);
  await checkLightbox(before[end]);
  await page.keyboard.press('Escape');
  expect(await albumFocus()).toEqual({ index: end, visible: true });
  const after = await order();
  expect(after.length).toBe(before.length);
  expect(after.every((src, i) => src === before[i])).toBe(true);
  const top = await page.evaluate(() => scrollY);
  await page.keyboard.press('Enter');
  await checkLightbox(before[end]);
  await page.keyboard.press('Escape');
  expect(await albumFocus()).toEqual({ index: end, visible: true });
  expect(await page.evaluate(() => scrollY)).toBe(top);
});

test.skipIf(!bigAlbum)('相册首尾循环后转屏，下拉关闭并转回竖屏仍定位最后查看的照片', async () => {
  if (!bigAlbum) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/us/albums/${bigAlbum.slug}/`);
  const links = page.locator('#album-photos a[data-pswp]');
  const last = (await links.count()) - 1;
  const end = (await links.last().isVisible()) ? last : 0;
  const start = links.nth(last - end);
  await ((await start.isVisible()) ? start : page.locator('.detail__open')).press('Enter');
  await waitForViewer();
  await turnPhoto(end, end === last ? 'ArrowLeft' : 'ArrowRight');
  await checkLightbox(await links.nth(end).getAttribute('href'));
  await page.setViewportSize({ width: 915, height: 412 });
  await page.waitForFunction(() => window.pswp?.viewportSize.x === innerWidth);
  await page.mouse.move(455, 118);
  await page.mouse.down();
  await page.mouse.move(455, 398, { steps: 14 });
  // PhotoSwipe 按动画帧采样拖动，等背景实际变淡再松手。
  await page.waitForFunction(() => (window.pswp?.bgOpacity ?? 1) < 0.6);
  await page.mouse.up();
  expect(await albumFocus()).toEqual({ index: end, visible: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  expect(await albumFocus()).toEqual({ index: end, visible: true });
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForFunction(() => scrollY === 0);
  await page.setViewportSize({ width: 915, height: 412 });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test.skipIf(!bigAlbum)('轮播已前进时翻回隐藏封面，返回按钮恢复对应首图并可重新打开', async () => {
  if (!bigAlbum) return;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.goto(`/us/albums/${bigAlbum.slug}/`);
  const hero = page.locator('.detail__hero-slide.is-active');
  const initial = await hero.getAttribute('data-large');
  const links = page.locator('#album-photos a[data-pswp]');
  const cover = await links.evaluateAll((nodes) =>
    nodes.findIndex((a) => !a.getClientRects().length),
  );
  expect(cover).toBeGreaterThanOrEqual(0);
  await page.locator('.detail__nav a').first().hover();
  await page.clock.fastForward(
    Number(await page.locator('.detail__hero').getAttribute('data-interval')),
  );
  expect((await hero.getAttribute('data-large')) === initial).toBe(false);
  await links.nth((cover + 1) % bigAlbum.photos.length).press('Enter');
  await waitForViewer();
  await turnPhoto(cover, 'ArrowLeft');
  await page.locator('.pswp__button--back').click();
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
  expect((await hero.getAttribute('data-large')) === initial).toBe(true);
  expect(await links.nth(cover).isHidden()).toBe(true);
  await page.keyboard.press('Enter');
  await checkLightbox(initial);
});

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
    // 卡片已在视口内。WebKit 的定位器点击可能在入场动画期间再次滚动，改变刚记录的位置。
    const card = await last.boundingBox();
    if (!card) throw new Error('相册卡片不可见');
    await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);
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
        const viewer = window.pswp;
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
    const pswp = window.pswp;
    return (
      pswp &&
      !pswp.mainScroll.isShifted() &&
      pswp.currSlide?.data.element?.dataset.photo !==
        document.querySelector<HTMLElement>('.detail__hero-slide.is-active')?.dataset.photo
    );
  });
  expect(await page.evaluate(() => window.pswp?.getThumbBounds())).toBeUndefined();
  const interval = Number(await page.locator('.detail__hero').getAttribute('data-interval'));
  await page.clock.fastForward(interval);
  expect(await initial.getAttribute('data-photo')).toBe(photo);
  const index = await page.evaluate(() => window.pswp?.currIndex ?? -1);
  await page.locator('.pswp__button--back').click();
  expect(await albumFocus()).toEqual({ index, visible: true });
  // 翻图后落在网格。滚回首图，焦点和指针都移到导航时才应恢复轮播。
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  const returnLink = page.locator('.detail__nav a').first();
  await returnLink.hover();
  await returnLink.focus();
  await page.clock.fastForward(interval);
  expect((await initial.getAttribute('data-photo')) === photo).toBe(false);
});

test.skipIf(!bigAlbum)('灯箱关闭动画中后退，旧相册不再抢回焦点', async () => {
  if (!bigAlbum) return;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await home();
  await page.locator(`.album-card[data-slug="${bigAlbum.slug}"]`).click();
  await page.locator('.detail__open').waitFor();
  await waitForTransition();
  const link = page.locator('.detail__item:not([hidden]) a').nth(5);
  await link.press('Enter');
  await waitForViewer();
  const refocused = await page.evaluateHandle(() => {
    const record = { returned: false };
    const gallery = document.querySelector('#album-gallery');
    document.addEventListener(
      'astro:before-preparation',
      () => {
        gallery?.addEventListener('focusin', () => {
          record.returned = true;
        });
      },
      { once: true },
    );
    return record;
  });
  await page.keyboard.press('Escape');
  await page.goBack();
  await page.locator('.hero.is-enhanced').waitFor();
  await waitForTransition();
  expect(await refocused.evaluate((record) => record.returned)).toBe(false);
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
    if (early) await page.waitForFunction(() => window.pswp?.opener.isOpening);
    else await waitForViewer();
    await page.goBack();
    expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
    await page.goBack();
    await page.locator('.hero.is-enhanced').waitFor();
    await waitForTransition();
    expect(await page.evaluate(() => !!window.pswp)).toBe(false);
    await enter();
    await waitForViewer();
    await page.keyboard.press('Escape');
    await page.locator('.pswp').waitFor({ state: 'detached' });
    const thumb = page.locator('.detail__item:not([hidden]) a').first();
    if (!(await thumb.count())) return;
    const src = await thumb.getAttribute('href');
    await thumb.click();
    await waitForViewer();
    await checkLightbox(src);
    const origin = await page.evaluate(() => window.pswp?.getThumbBounds());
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

test.skipIf(!multiPhotoAlbum)('导航空白处可直接点开下方照片，返回按钮仍可用', async () => {
  if (!multiPhotoAlbum) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/us/albums/${multiPhotoAlbum.slug}/`);
  const thumb = page.locator('.detail__item:not([hidden]) a').first();
  await thumb.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const nav = page.locator('.detail__nav');
  const hit = await nav.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = 110,
      y = r.y + r.height / 2;
    return { x, y, hasPhoto: !!document.elementFromPoint(x, y)?.closest('a[data-pswp]') };
  });
  expect(hit.hasPhoto).toBe(true);
  await page.mouse.click(hit.x, hit.y);
  await checkLightbox(await thumb.getAttribute('href'));
  await page.keyboard.press('Escape');
  await page.locator('.pswp').waitFor({ state: 'detached' });
  await nav.locator('a').first().click();
  await page.locator('.hero.is-enhanced').waitFor();
});

test('清晰图加载后首页渐变遮罩仍在照片之上', async () => {
  await home();
  await page.waitForSelector('.hero-slide.is-active .hero-img[src]:not(.is-loading)');
  const above = await page.locator('.hero-slide.is-active').evaluate((slide) => {
    const layers = document.elementsFromPoint(20, 32).filter((el) => slide.contains(el));
    const veil = slide.querySelector('.hero-veil');
    const photo = slide.querySelector('.hero-img');
    if (!veil || !photo) return false;
    return layers.includes(veil) && layers.indexOf(veil) < layers.indexOf(photo);
  });
  expect(above).toBe(true);
});

test.skipIf(!multiPhotoAlbum)(
  '网格只排除实际初始封面，原始第一张与其他照片可直接查看',
  async () => {
    if (!multiPhotoAlbum) return;
    const { slug, photos } = multiPhotoAlbum;
    for (const suffix of ['', `?photo=${encodeURIComponent(photos[1].file)}`]) {
      await page.goto(`/us/albums/${slug}/${suffix}`);
      const state = await page.locator('#album-gallery').evaluate((gallery) => {
        const slides = [...gallery.querySelectorAll<HTMLElement>('.detail__hero-slide')];
        const active = gallery.querySelector<HTMLElement>('.detail__hero-slide.is-active')?.dataset
          .photo;
        const links = [...gallery.querySelectorAll<HTMLAnchorElement>('a[data-pswp]')];
        const visible = links
          .filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0)
          .map((el) => el.dataset.photo);
        const order = links.map((link) => link.dataset.photo);
        return {
          direct: new Set([active, ...visible]).size,
          grid: visible.length,
          duplicate: visible.includes(active),
          ordered: slides.every(
            (slide) => order[Number(slide.dataset.index)] === slide.dataset.photo,
          ),
        };
      });
      expect(state).toEqual({
        direct: photos.length,
        grid: photos.length - 1,
        duplicate: false,
        ordered: true,
      });
    }
  },
);

test('照片操作均有可读名称，首图支持回车和关闭后焦点恢复', async () => {
  for (const album of albums) {
    if (!album.photos.length) continue;
    await page.goto(`/us/albums/${album.slug}/`);
    const grid = page.locator('.detail__gallery');
    expect(await grid.getByRole('link', { name: '', exact: true }).count()).toBe(0);
    const button = page.getByRole('button', { name: /查看大图/ });
    const active = page.locator('.detail__hero-slide.is-active');
    expect(await button.isVisible()).toBe(true);
    await button.press('Enter');
    await checkLightbox(await active.getAttribute('data-large'));
    await page.keyboard.press('Escape');
    await page.locator('.pswp').waitFor({ state: 'detached' });
    expect(await button.evaluate((el) => document.activeElement === el)).toBe(true);
  }
  if (!dated.length) return;
  await home();
  await page.locator('[data-calendar-open]').click();
  await page.locator('.calendar-day--has').first().click();
  const day = page.locator('#day-photos');
  await day.locator('a').first().waitFor();
  expect(await day.getByRole('link').count()).toBeGreaterThan(0);
  expect(await day.getByRole('link', { name: '', exact: true }).count()).toBe(0);
});

test.skipIf(albums.length < 3)('桌面相册等宽三列铺满，更多相册在下一行显示', async () => {
  await home();
  const row = page.locator('#album-grid');
  await row.evaluate((el) => el.append(el.children[0].cloneNode(true)));
  for (const width of [1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await row.evaluate((el) => {
      const [a, b, c, d] = [...el.children].map((item) => item.getBoundingClientRect());
      return {
        even: Math.abs(a.width - b.width) < 1 && Math.abs(a.width - c.width) < 1,
        full: Math.abs(c.right - el.getBoundingClientRect().right) < 1,
        wraps: d.top >= a.bottom && Math.abs(d.left - a.left) < 1,
        overflow: el.scrollWidth - el.clientWidth,
      };
    });
    expect(layout).toEqual({ even: true, full: true, wraps: true, overflow: 0 });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
});

test.skipIf(!bigAlbum)('手机长相册可切换双列总览，定位当前照片并正常开图', async () => {
  if (!bigAlbum) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/us/albums/${bigAlbum.slug}/`);
  const photos = page.locator('.detail__item:not([hidden]) a');
  const anchor = photos.nth(10);
  const src = await anchor.getAttribute('href');
  await anchor.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const overview = page.getByRole('button', { name: '总览', exact: true });
  const full = page.getByRole('button', { name: '大图', exact: true });
  expect(await overview.isVisible()).toBe(true);
  const width = (await anchor.boundingBox())?.width ?? 0;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await overview.click();
  expect(await overview.getAttribute('aria-pressed')).toBe('true');
  expect((await anchor.boundingBox())?.width).toBeLessThanOrEqual(width / 2);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(height / 2);
  const visible = () =>
    anchor.evaluate(
      (el) =>
        el.getBoundingClientRect().bottom > 100 && el.getBoundingClientRect().top < innerHeight,
    );
  expect(await visible()).toBe(true);
  await anchor.click();
  await checkLightbox(src);
  await page.keyboard.press('Escape');
  await page.locator('.pswp').waitFor({ state: 'detached' });
  await full.click();
  expect(await visible()).toBe(true);
  expect((await anchor.boundingBox())?.width).toBeCloseTo(width, 0);
  await page.setViewportSize({ width: 1024, height: 768 });
  expect(await overview.isVisible()).toBe(false);
});

test.skipIf(!dated.length)('日历双列总览保留照片和看图顺序', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await home();
  await page.locator('[data-calendar-open]').click();
  await page.locator('.calendar-day--has').last().click();
  const dialog = page.locator('#day-dialog');
  const photos = dialog.locator('a[data-pswp]');
  await photos.first().waitFor();
  const count = await photos.count();
  const overview = dialog.getByRole('button', { name: '总览', exact: true });
  expect(await overview.isVisible()).toBe(count > 1);
  if (count < 2) return;
  const first = photos.first();
  const src = await first.getAttribute('href');
  const width = (await first.boundingBox())?.width ?? 0;
  await overview.click();
  expect((await first.boundingBox())?.width).toBeLessThanOrEqual(width / 2);
  expect(await photos.count()).toBe(count);
  await first.click();
  await checkLightbox(src);
});

test.skipIf(!multiPhotoAlbum)('无图注时保留原色，有图注才添加遮罩', async () => {
  if (!multiPhotoAlbum) return;
  const verify = async (selector: string) => {
    const states = await page
      .locator(selector)
      .first()
      .evaluate((el) => {
        el.querySelector('figcaption')?.remove();
        const gradient = () => getComputedStyle(el, '::after').content !== 'none';
        const empty = gradient();
        const caption = document.createElement('figcaption');
        caption.textContent = '示例';
        el.appendChild(caption);
        return [empty, gradient()];
      });
    expect(states).toEqual([false, true]);
  };
  await page.goto(`/us/albums/${multiPhotoAlbum.slug}/`);
  await verify('.detail__item:not([hidden])');
  if (!dated.length) return;
  await home();
  await page.locator('[data-calendar-open]').click();
  await page.locator('.calendar-day--has').last().click();
  await verify('.day-photo');
});

test.skipIf(!dated.length)('仅首页加载日历，往返相册后仍能打开当日照片', async () => {
  await home();
  await page.locator('.album-card').first().click();
  await page.locator('#album-gallery').waitFor();
  expect(await page.locator('#calendar-data, #calendar-dialog, #day-dialog').count()).toBe(0);
  await page.locator('.detail__nav a').first().click();
  await page.locator('.hero.is-enhanced').waitFor();
  await page.locator('[data-calendar-open]').click();
  await page.locator('.calendar-day--has').last().click();
  await page.locator('#day-photos .day-photo a').first().waitFor();
});

test('手机焦点同时作用于占位和清晰图，桌面沿用原构图', async () => {
  await home();
  const frame = page.locator('.hero-slide.is-active');
  await frame.evaluate((el) => {
    el.style.setProperty('--focus', '40% 50%');
    el.style.setProperty('--mobile-focus', '65% 35%');
  });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const pos = await Promise.all([
      frame.locator('.hero-img').evaluate((el) => getComputedStyle(el).objectPosition),
      frame.locator('.hero-placeholder').evaluate((el) => getComputedStyle(el).backgroundPosition),
    ]);
    const expected = width === 390 ? '65% 35%' : '40% 50%';
    expect(pos).toEqual([expected, expected]);
  }
});

test.skipIf(!bigAlbum)('总览中翻到的右栏照片在切回大图后仍可见', async () => {
  if (!bigAlbum) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/us/albums/${bigAlbum.slug}/`);
  await page.getByRole('button', { name: '总览', exact: true }).click();
  await page.evaluate(() =>
    scrollTo({ top: document.documentElement.scrollHeight / 2, behavior: 'instant' }),
  );
  const photos = page.locator('#album-photos a[data-pswp]');
  const index = await photos.evaluateAll((links) =>
    links.findIndex((link, i) => {
      const rect = link.getBoundingClientRect();
      return (
        links[i - 1]?.getClientRects().length &&
        rect.x > innerWidth / 2 &&
        rect.top < innerHeight - 100 &&
        rect.bottom > 180
      );
    }),
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const chosen = photos.nth(index);
  await photos.nth(index - 1).click();
  await waitForViewer();
  await turnPhoto(index);
  await checkLightbox(await chosen.getAttribute('href'));
  await page.keyboard.press('Escape');
  expect(await albumFocus()).toEqual({ index, visible: true });
  await page.getByRole('button', { name: '大图', exact: true }).click();
  expect(
    await chosen.evaluate((link) => {
      const r = link.getBoundingClientRect();
      return r.top < innerHeight && r.bottom > 110;
    }),
  ).toBe(true);
});

const calendarDates = [...new Set(dated.map((row) => row.date))].sort();
const calendarMonths = [...new Set(calendarDates.map((date) => date.slice(0, 7)))];
const lastDate = calendarDates.at(-1) ?? '';
const photoModule = /\/photoswipe[^/]*\.js(?:\?.*)?$/;

function albumAddress(slug: string, file: string, viewer = true) {
  const url = new URL(`/us/albums/${encodeURIComponent(slug)}/`, server.url);
  url.searchParams.set('photo', file);
  if (viewer) url.searchParams.set('view', '1');
  return url;
}

test.skipIf(!multiPhotoAlbum)('相册单张分享 · 普通封面只选首图，失效直达不加载灯箱', async () => {
  if (!multiPhotoAlbum) return;
  const { slug, photos } = multiPhotoAlbum;
  let requests = 0;
  page.on('request', (request) => {
    if (photoModule.test(request.url())) requests++;
  });
  const cover = page.locator('.detail__hero-slide.is-active');
  await page.goto(albumAddress(slug, photos[1].file, false).href);
  expect((await cover.getAttribute('data-photo')) === photos[1].file).toBe(true);
  expect(await page.locator('.pswp').count()).toBe(0);
  for (const file of ['removed+测试&01.jpg', '']) {
    const url = albumAddress(slug, file);
    url.searchParams.set('ref', 'test');
    await page.goto(url.href);
    await page.locator('#album-gallery[data-pswp-bound]').waitFor();
    expect(new URL(page.url()).search).toBe('?ref=test');
    expect(await cover.isVisible()).toBe(true);
    expect(await page.locator('.pswp').count()).toBe(0);
  }
  expect(requests).toBe(0);
});

test.skipIf(!bigAlbum)('相册单张分享 · 复制当前照片，换序和刷新后直达，仅退一层', async () => {
  if (!bigAlbum) return;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text;
        },
      },
    });
  });
  const { slug, photos } = bigAlbum;
  const entry = albumAddress(slug, photos[1].file, false);
  entry.searchParams.set('ref', 'home');
  entry.hash = 'album-photos';
  await page.goto(entry.href);
  const links = page.locator('#album-photos a[data-pswp]');
  const start = (await links.nth(4).isVisible()) ? 4 : 6;
  const target = links.nth(start + 1);
  const file = await target.getAttribute('data-photo');
  if (!file) throw Error('缺少照片标识');
  const src = await target.getAttribute('href');
  const expected = albumAddress(slug, file);
  const order = () => links.evaluateAll((nodes) => nodes.map((a) => a.getAttribute('href')));
  const before = await order();
  await links.nth(start).press('Enter');
  await waitForViewer();
  await turnPhoto(start + 1);
  const share = page.getByRole('button', { name: '复制单张照片链接' });
  expect(await share.count()).toBe(1);
  await share.click();
  expect(await page.getByText('已复制单张链接').isVisible()).toBe(true);
  expect((await page.locator('body').getAttribute('data-copied')) === expected.href).toBe(true);
  await page.keyboard.press('Escape');
  await page.waitForURL(entry.href);
  expect(await albumFocus()).toEqual({ index: start + 1, visible: true });
  await page.goto('/us/');
  await page.goto(expected.href);
  await checkLightbox(src);
  const length = await page.evaluate(() => history.length);
  await page.reload();
  await checkLightbox(src);
  expect(await page.evaluate(() => history.length)).toBe(length);
  expect((await order()).some((item, i) => item !== before[i])).toBe(true);
  await page.goBack();
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
  expect(page.url() === albumAddress(slug, file, false).href).toBe(true);
  await page.goForward();
  await checkLightbox(src);
  await page.locator('.pswp__button--back').click();
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
  await page.goBack();
  await page.locator('.hero.is-enhanced').waitFor();
});

test.skipIf(!bigAlbum)(
  '相册单张分享 · 翻页替换本层，后退前进保留网格、焦点和路由状态',
  async () => {
    if (!bigAlbum) return;
    await page.setViewportSize({ width: 390, height: 844 });
    await home();
    await page.locator(`.album-card[data-slug="${bigAlbum.slug}"]`).click();
    await page.locator('.detail__open').waitFor();
    await waitForTransition();
    const base = page.url();
    const state = await page.evaluate(() => {
      history.replaceState({ ...history.state, other: { retained: true } }, '');
      return { length: history.length, ...history.state };
    });
    const links = page.locator('#album-photos a[data-pswp]');
    const root = await page.locator('#album-gallery').elementHandle();
    const start = (await links.nth(8).isVisible()) ? 8 : 10;
    const end = (await links.nth(start + 3).isVisible()) ? start + 3 : start + 4;
    const src = await links.nth(end).getAttribute('href');
    const file = await links.nth(end).getAttribute('data-photo');
    await links.nth(start).press('Enter');
    await waitForViewer();
    for (let i = start + 1; i <= end; i++) await turnPhoto(i);
    expect(await page.evaluate(() => ({ length: history.length, ...history.state }))).toMatchObject(
      {
        ...state,
        length: state.length + 1,
      },
    );
    const url = new URL(page.url());
    expect(url.searchParams.get('view')).toBe('1');
    expect(url.searchParams.get('photo') === file).toBe(true);
    await page.goBack();
    expect(await albumFocus()).toEqual({ index: end, visible: true });
    expect(page.url() === base).toBe(true);
    expect(await page.evaluate(() => history.state)).toMatchObject({ other: { retained: true } });
    const top = await page.evaluate(() => scrollY);
    await page.goForward();
    await checkLightbox(src);
    expect(await root?.evaluate((el) => el.isConnected)).toBe(true);
    await page.keyboard.press('Escape');
    expect(await albumFocus()).toEqual({ index: end, visible: true });
    expect(await page.evaluate(() => scrollY)).toBe(top);
    await page.goBack();
    await page.locator('.hero.is-enhanced').waitFor();
    await page.goForward();
    await page.locator('.detail__open').waitFor();
    await waitForTransition();
    expect(await page.locator('.pswp').count()).toBe(0);
    await page.goForward();
    await checkLightbox(src);
  },
);

test.skipIf(!multiPhotoAlbum)('相册单张分享 · 手动复制框选中链接，Esc 只收起输入框', async () => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined }),
  );
  await openAlbumViewer();
  const button = page.getByRole('button', { name: '复制单张照片链接' });
  expect(await button.count()).toBe(1);
  await button.press('Enter');
  const field = page.getByLabel('单张照片链接', { exact: true });
  expect((await field.inputValue()) === page.url()).toBe(true);
  expect(
    await field.evaluate(
      (el: HTMLInputElement) =>
        el.matches(':focus') &&
        el.readOnly &&
        el.selectionStart === 0 &&
        el.selectionEnd === el.value.length,
    ),
  ).toBe(true);
  const url = page.url();
  await field.press('ArrowLeft');
  expect(page.url() === url).toBe(true);
  await page.keyboard.press('Escape');
  expect(await field.isVisible()).toBe(false);
  expect(await button.evaluate((el) => el.matches(':focus'))).toBe(true);
  await page.keyboard.press('Escape');
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
});

test.skipIf(!multiPhotoAlbum)('相册单张分享 · 直达等待时后退取消，前进恢复原图', async () => {
  if (!multiPhotoAlbum) return;
  const { slug, photos } = multiPhotoAlbum;
  const release = await holdPhotos(photoModule);
  try {
    await page.goto(albumAddress(slug, photos[1].file).href, { waitUntil: 'domcontentloaded' });
    const cancel = page.getByRole('button', { name: '取消打开' });
    await cancel.waitFor({ timeout: 2200 });
    const src = await page.locator('.detail__hero-slide.is-active').getAttribute('data-large');
    // WebKit 的 load 仍在等被拦截的动态模块，只等历史导航提交。
    await page.goBack({ waitUntil: 'commit' });
    await cancel.waitFor({ state: 'detached' });
    await finishModule(release);
    expect(await page.locator('.pswp').count()).toBe(0);
    expect(new URL(page.url()).searchParams.has('view')).toBe(false);
    expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
    await page.goForward();
    await checkLightbox(src);
  } finally {
    release();
  }
});

test.skipIf(!multiPhotoAlbum)('相册单张分享 · 模块失败退回相册，重试原照片可正常退出', async () => {
  if (!multiPhotoAlbum) return;
  const { slug, photos } = multiPhotoAlbum;
  const file = photos[0].file;
  await page.route(photoModule, (route) => route.abort(), { times: 1 });
  await page.goto(albumAddress(slug, file).href);
  const retry = page.getByRole('button', { name: '重试打开' });
  await retry.waitFor({ timeout: 2200 });
  await page.waitForURL(albumAddress(slug, file, false).href);
  await retry.click();
  await checkLightbox(`/us/${photoMedia(slug, file)?.large}`);
  await page.goBack();
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
});

test.skipIf(!multiPhotoAlbum)('相册单张分享 · 开场时后退再前进，不被旧动画关闭', async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(`/us/albums/${multiPhotoAlbum?.slug}/`);
  const hero = page.locator('.detail__open');
  const src = await page.locator('.is-active.detail__hero-slide').getAttribute('data-large');
  await hero.press('Enter');
  await page.waitForFunction(() => window.pswp?.opener.isOpening);
  expect(new URL(page.url()).searchParams.get('view')).toBe('1');
  const original = await page.locator('.pswp').elementHandle();
  await page.goBack();
  await page.goForward();
  await page.waitForFunction((node) => !node?.isConnected, original);
  await checkLightbox(src);
  await page.keyboard.press('Escape');
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
});

test.skipIf(!bigAlbum)('相册单张分享 · 文件名特殊字符原样往返，网格刷新保留原封面', async () => {
  if (!bigAlbum) return;
  const { slug, photos } = bigAlbum;
  const file = '夏日 ＆ 海+01#50%&"?.jpg';
  await page.addInitScript(
    ({ old, file }) => {
      document.addEventListener('readystatechange', () => {
        if (document.readyState !== 'interactive') return;
        for (const el of document.querySelectorAll<HTMLElement>('#album-gallery [data-photo]')) {
          if (el.dataset.photo === old) el.dataset.photo = file;
        }
      });
      Object.defineProperty(navigator, 'clipboard', { value: undefined });
    },
    { old: photos[1].file, file },
  );
  const base = albumAddress(slug, photos[0].file, false);
  await page.goto(base.href);
  const src = `/us/${photoMedia(slug, photos[1].file)?.large}`;
  const target = page.locator(`#album-photos a[href="${src}"]`);
  await target.press('Enter');
  await checkLightbox(src);
  await page.locator('.pswp__button--copy-photo').click();
  const address = await page.getByLabel('单张照片链接', { exact: true }).inputValue();
  expect(address).toBe(albumAddress(slug, file).href);
  await page.reload();
  await checkLightbox(src);
  expect(
    (await page.locator('.detail__hero-slide.is-active').getAttribute('data-photo')) ===
      photos[0].file,
  ).toBe(true);
  await page.goBack();
  await page.locator('.pswp').waitFor({ state: 'detached' });
  expect(page.url() === base.href).toBe(true);
  expect(await target.evaluate((el) => el.matches(':focus'))).toBe(true);
  await page.goto('/us/');
  await page.goto(address);
  await checkLightbox(src);
  await page.keyboard.press('Escape');
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
});

test.skipIf(!multiPhotoAlbum)(
  '相册单张分享 · 信息展开或翻页后过期的剪贴板请求不会抢走焦点',
  async () => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: () =>
            new Promise((_, reject) => {
              document.addEventListener('deny-copy', () => reject(Error('denied')), { once: true });
            }),
        },
      });
    });
    await openAlbumViewer();
    const copy = page.locator('.pswp__button--copy-photo');
    await copy.press('Enter');
    await infoButton().press('Enter');
    await page.evaluate(() => document.dispatchEvent(new Event('deny-copy')));
    expect(await page.locator('.calendar-share').isHidden()).toBe(true);
    expect(await infoPanel().evaluate((el) => el.matches(':focus'))).toBe(true);
    await copy.press('Enter');
    const index = await page.evaluate(() => window.pswp?.currIndex ?? -1);
    await turnPhoto((index + 1) % (await page.locator('#album-photos a').count()));
    await page.evaluate(() => document.dispatchEvent(new Event('deny-copy')));
    expect(await page.locator('.calendar-share').isHidden()).toBe(true);
    expect(await copy.evaluate((el) => el.matches(':focus'))).toBe(true);
  },
);

const datedAlbum = albums.find(
  (a) => a.photos.length > 1 && a.photos.every((photo) => photoMedia(a.slug, photo.file)?.date),
);
test.skipIf(!datedAlbum)(
  '相册单张分享 · 从轮播进入拍摄日再后退，缩放起点仍是原来那一张',
  async () => {
    if (!datedAlbum) return;
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.clock.install();
    const { slug, photos } = datedAlbum;
    await page.goto(albumAddress(slug, photos[0].file, false).href);
    const active = page.locator('.detail__hero-slide.is-active');
    await page.locator('.detail__nav a').first().hover();
    await page.clock.fastForward(
      Number(await page.locator('.detail__hero').getAttribute('data-interval')),
    );
    const file = await active.getAttribute('data-photo');
    expect(file === photos[0].file).toBe(false);
    const src = await active.getAttribute('data-large');
    await page.locator('.detail__open').press('Enter');
    await waitForViewer();
    await infoButton().click();
    await infoPanel().getByRole('link', { name: '查看当日照片' }).click();
    await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
    await waitForTransition();
    await page.goBack();
    await page.locator('#calendar-dialog[open]').waitFor();
    await page.goBack();
    await page.locator('#calendar-dialog').waitFor({ state: 'hidden' });
    await page.goBack();
    await waitForViewer();
    await checkLightbox(src);
    expect((await active.getAttribute('data-photo')) === file).toBe(true);
    expect(
      (await page.locator('.detail__item[hidden] a').getAttribute('data-photo')) === photos[0].file,
    ).toBe(true);
    await page.keyboard.press('Escape');
    expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
    expect((await active.getAttribute('data-photo')) === file).toBe(true);
  },
);

async function finishModule(release: () => void) {
  const response = page.waitForResponse(photoModule);
  release();
  await (await response).finished();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

test.skipIf(!multiPhotoAlbum)(
  '相册慢网等待时 Esc 可立即取消，模块到达不再弹出，仍能重新打开',
  async () => {
    if (!multiPhotoAlbum) return;
    const release = await holdPhotos(photoModule);
    try {
      await page.goto(`/us/albums/${multiPhotoAlbum.slug}/`);
      const button = page.locator('.detail__open');
      const pending = page.waitForRequest(photoModule);
      await button.press('Enter');
      await pending;
      await page.keyboard.press('Escape');
      await finishModule(release);
      expect(await page.locator('.pswp').count()).toBe(0);
      expect(await button.evaluate((el) => el.matches(':focus'))).toBe(true);
      await page.keyboard.press('Enter');
      await checkLightbox(
        await page.locator('.detail__hero-slide.is-active').getAttribute('data-large'),
      );
    } finally {
      release();
    }
  },
);

test.skipIf(!bigAlbum)(
  '相册慢网显示取消入口，取消后改选网格再点首图仅打开最后一次选择',
  async () => {
    if (!bigAlbum) return;
    const release = await holdPhotos(photoModule);
    try {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`/us/albums/${bigAlbum.slug}/`);
      const grid = page.locator('.detail__item:not([hidden]) a');
      const hero = page.locator('.detail__open');
      await grid.nth(1).press('Enter');
      const cancel = page.getByRole('button', { name: '取消打开' });
      await cancel.waitFor({ timeout: 2500 });
      await cancel.click();
      expect(await grid.nth(1).evaluate((el) => el.matches(':focus'))).toBe(true);
      expect(await cancel.count()).toBe(0);
      await grid.nth(2).click();
      await hero.click();
      await finishModule(release);
      await checkLightbox(
        await page.locator('.detail__hero-slide.is-active').getAttribute('data-large'),
      );
      expect(await page.locator('.pswp').count()).toBe(1);
      expect(await cancel.count()).toBe(0);
    } finally {
      release();
    }
  },
);

test.skipIf(albums.length < 2)('等待灯箱模块时后退保留首页位置，前进后可重新看图', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await holdPhotos(photoModule);
  try {
    await home();
    const last = page.locator('.album-card').last();
    await last.evaluate((el) =>
      el.scrollIntoView({ block: 'center', inline: 'end', behavior: 'instant' }),
    );
    const position = () => page.locator('#album-grid').evaluate((el) => [scrollY, el.scrollLeft]);
    const before = await position();
    const rect = await last.boundingBox();
    if (!rect) throw Error('缺少相册入口');
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.locator('.detail__open').waitFor();
    await waitForTransition();
    const pending = page.waitForRequest(photoModule);
    await page.locator('.detail__open').press('Enter');
    await pending;
    await page.goBack();
    await page.locator('.hero.is-enhanced').waitFor();
    await waitForTransition();
    await finishModule(release);
    expect(await position()).toEqual(before);
    expect(await page.locator('.pswp, .lightbox-notice').count()).toBe(0);
    await page.goForward();
    await page.locator('.detail__open').waitFor();
    await waitForTransition();
    await page.locator('.detail__open').click();
    await checkLightbox(
      await page.locator('.detail__hero-slide.is-active').getAttribute('data-large'),
    );
    await page.goBack();
    expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
    await page.goBack();
    await page.locator('.hero.is-enhanced').waitFor();
    await waitForTransition();
    expect(await position()).toEqual(before);
  } finally {
    release();
  }
});

for (const entry of ['首图', '网格']) {
  test.skipIf(!bigAlbum)(`相册${entry}模块失败可重试同一张，页面与播放器保持不变`, async () => {
    if (!bigAlbum) return;
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.clock.install();
    await page.route(photoModule, (route) => route.abort(), { times: 1 });
    await page.goto(`/us/albums/${bigAlbum.slug}/`);
    await play();
    await page.locator('.player-toggle').press('Escape');
    const audio = await page.locator('audio').elementHandle();
    const url = page.url();
    const isHero = entry === '首图';
    const target = isHero
      ? page.locator('.detail__open')
      : page.locator('.detail__item:not([hidden]) a').nth(3);
    const active = page.locator('.detail__hero-slide.is-active');
    const expected = isHero
      ? await active.getAttribute('data-large')
      : await target.getAttribute('href');
    await target.press('Enter');
    const retry = page.getByRole('button', { name: '重试打开' });
    await retry.waitFor({ timeout: 2500 });
    expect(await page.getByText('照片查看器加载失败').isVisible()).toBe(true);
    expect(page.url()).toBe(url);
    expect(await target.evaluate((el) => el.matches(':focus'))).toBe(true);
    if (isHero) {
      const nav = page.locator('.detail__nav a').first();
      await nav.focus();
      await nav.hover();
      await page.clock.fastForward(
        Number(await page.locator('.detail__hero').getAttribute('data-interval')),
      );
      expect((await active.getAttribute('data-large')) === expected).toBe(false);
    }
    await retry.click();
    await waitForViewer();
    await checkLightbox(expected);
    expect(await retry.count()).toBe(0);
    expect(
      await page.evaluate(
        (el) => el === document.querySelector('audio') && !document.querySelector('audio')?.paused,
        audio,
      ),
    ).toBe(true);
  });
}

for (const calendar of [false, true]) {
  test.skipIf(calendar ? !dated.length : !bigAlbum)(
    `${calendar ? '日历' : '相册'}大图失败保留预览，重复重试只重新请求当前照片`,
    async () => {
      if (calendar) await openCalendarDay(busiest);
      else {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`/us/albums/${bigAlbum?.slug}/`);
      }
      await play();
      await page.locator('.player-toggle').press('Escape');
      const link = page
        .locator(calendar ? '#day-photos a' : '.detail__item:not([hidden]) a')
        .first();
      await link.scrollIntoViewIfNeeded();
      await link.locator('img[src]').waitFor();
      await page.waitForFunction(
        (el) => {
          const img = el?.querySelector('img');
          return img?.complete && img.naturalWidth > 0;
        },
        await link.elementHandle(),
      );
      const thumb = await link.locator('img').evaluate((img: HTMLImageElement) => img.currentSrc);
      const src = await link.getAttribute('href');
      const requests: string[] = [];
      let allow = false;
      await page.route(/-large\.webp(?:\?.*)?$/, (route) => {
        const url = new URL(route.request().url());
        requests.push(url.pathname);
        return url.pathname === src && !allow ? route.abort() : route.continue();
      });
      await link.press('Enter');
      await waitForViewer();
      const original = await page.locator('.pswp').elementHandle();
      const url = page.url();
      const retry = page.getByRole('button', { name: '重新加载这张照片' });
      await retry.waitFor({ timeout: 2500 });
      expect(await page.locator('.pswp .lightbox-notice [role="status"]').textContent()).toBe(
        '大图加载失败',
      );
      const preview = page.locator('.pswp__item[aria-hidden="false"] img.pswp__img--placeholder');
      await preview.evaluate(async (img: HTMLImageElement) => img.decode());
      expect(
        await preview.evaluate(
          (img: HTMLImageElement, thumb) => img.src === thumb && img.clientWidth > 0,
          thumb,
        ),
      ).toBe(true);
      const start = await page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0);
      const before = requests.length;
      await retry.click();
      await retry.waitFor();
      expect(await preview.isVisible()).toBe(true);
      allow = true;
      await retry.press('Enter');
      await checkLightbox(src);
      expect(await retry.isVisible()).toBe(false);
      expect(requests.slice(before).length).toBe(2);
      expect(requests.slice(before).every((path) => path === src)).toBe(true);
      expect(page.url()).toBe(url);
      expect(await original?.evaluate((el) => el.isConnected)).toBe(true);
      expect(
        await page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0),
      ).toBeGreaterThan(start);
      await page.keyboard.press('Escape');
      await page.locator('.pswp').waitFor({ state: 'detached' });
      if (calendar) await page.waitForURL((url) => !url.searchParams.has('photo'));
      expect(await link.evaluate((el) => el.matches(':focus'))).toBe(true);
    },
  );
}

test.skipIf(!bigAlbum)('相邻大图预取失败不打断看图，切到该张才提示，翻走后收起', async () => {
  if (!bigAlbum) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.goto(`/us/albums/${bigAlbum.slug}/`);
  const links = page.locator('#album-photos a[data-pswp]');
  const start = (await links.nth(4).isVisible()) ? 4 : 6;
  const path = await links.nth(start + 1).getAttribute('href');
  const failed = page.waitForEvent('requestfailed', (req) => new URL(req.url()).pathname === path);
  await page.route(
    (url) => url.pathname === path,
    (route) => route.abort(),
  );
  await links.nth(start).press('Enter');
  await waitForViewer();
  await failed;
  const retry = page.getByRole('button', { name: '重新加载这张照片' });
  expect(await retry.isVisible()).toBe(false);
  await turnPhoto(start + 1);
  await retry.waitFor();
  await page.clock.fastForward(1500);
  const image = page.locator('.pswp__item[aria-hidden="false"] img.pswp__img--placeholder');
  await image.evaluate((img: HTMLImageElement) => img.decode());
  expect(await image.isVisible()).toBe(true);
  await turnPhoto(start, 'ArrowLeft');
  expect(await retry.isVisible()).toBe(false);
  await checkLightbox(await links.nth(start).getAttribute('href'));
  await turnPhoto(start + 1);
  await retry.waitFor();
  await page.keyboard.press('Escape');
  expect(await albumFocus()).toEqual({ index: start + 1, visible: true });
  const fraction = await links.nth(start + 1).evaluate((link) => {
    const r = link.getBoundingClientRect();
    const top =
      document.querySelector('[data-gallery-mode="album-photos"]')?.getBoundingClientRect()
        .bottom ?? 0;
    return (
      (Math.min(r.bottom, innerHeight) - Math.max(r.top, top)) /
      Math.min(r.height, innerHeight - top)
    );
  });
  expect(fraction).toBeGreaterThanOrEqual(0.79);
});

async function openCalendarDay(date = lastDate) {
  await page.setViewportSize({ width: 390, height: 844 });
  await home();
  await page.locator('[data-calendar-open]').click();
  if (date.slice(0, 7) !== lastDate.slice(0, 7))
    await page.locator('[data-month-picker]').selectOption(date.slice(0, 7));
  await page.locator(`[data-date="${date}"]`).click();
  await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
}

test.skipIf(!dated.length)('当日照片慢网按 Esc 只取消等待，不关闭当日或多退一层', async () => {
  const release = await holdPhotos(photoModule);
  try {
    await openCalendarDay(busiest);
    const url = page.url();
    const link = page.locator('#day-photos a').first();
    await link.press('Enter');
    await page.getByRole('button', { name: '取消打开' }).waitFor({ timeout: 2500 });
    await page.keyboard.press('Escape');
    await finishModule(release);
    expect(page.url()).toBe(url);
    expect(await page.locator('.pswp').count()).toBe(0);
    expect(await link.evaluate((el) => el.matches(':focus'))).toBe(true);
    await page.goBack();
    await page.locator('#calendar-dialog[open]').waitFor();
  } finally {
    release();
  }
});

test.skipIf(!dated.length)(
  '日历慢网退出时取消待打开的大图，即使返回后改选无照片的日期',
  async () => {
    const release = Promise.withResolvers<void>();
    await page.route(photoModule, async (route) => {
      await release.promise;
      await route.continue();
    });
    await openCalendarDay();
    const pending = page.waitForRequest(photoModule);
    await page.locator('#day-photos a').first().click();
    await pending;
    await page.locator('[data-open-calendar]').click();
    await page.locator('[data-month-next]').click();
    await page.locator('button.calendar-day').first().click();
    await page.locator('.day-empty').waitFor();
    const finished = page.waitForResponse(photoModule);
    release.resolve();
    await (await finished).finished();
    await page.waitForFunction(() =>
      performance
        .getEntriesByType('resource')
        .some((entry) => entry.name.includes('photoswipe') && entry.name.includes('.js')),
    );
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    expect(await page.locator('.pswp').count()).toBe(0);
    expect(await page.locator('.day-empty').isVisible()).toBe(true);
  },
);

test.skipIf(!dated.length)('日历单图直达遇到模块失败，原位重试后仍逐层后退和前进', async () => {
  await openCalendarDay(busiest);
  const last = page.locator('#day-photos a').last();
  const src = await last.getAttribute('href');
  const id = await last.getAttribute('data-photo-id');
  await page.route(photoModule, (route) => route.abort(), { times: 1 });
  await page.goto(`/us/?date=${busiest}&photo=${id}`);
  const retry = page.getByRole('button', { name: '重试打开' });
  await retry.waitFor();
  await page.waitForURL((url) => !url.searchParams.has('photo'));
  expect(new URL(page.url()).searchParams.get('date')).toBe(busiest);
  await retry.click();
  await checkLightbox(src);
  await page.goBack();
  await page.locator('.pswp').waitFor({ state: 'detached' });
  expect(await page.locator('#day-dialog[open]').isVisible()).toBe(true);
  await page.goForward();
  await checkLightbox(src);
  await page.keyboard.press('Escape');
  await page.locator('.pswp').waitFor({ state: 'detached' });
  await page.waitForURL((url) => !url.searchParams.has('photo'));
  await page.goBack();
  await page.locator('#calendar-dialog[open]').waitFor();
});

test.skipIf(calendarDates.length < 2)(
  '等待灯箱模块时直接切日不打开旧照片，新日期可继续看图',
  async () => {
    const release = await holdPhotos(photoModule);
    try {
      await openCalendarDay();
      const pending = page.waitForRequest(photoModule);
      await page.locator('#day-photos a').first().click();
      await pending;
      await page.locator('[data-day-prev]').click();
      await page.locator('#day-dialog[aria-busy=false]').waitFor();
      await finishModule(release);
      expect(new URL(page.url()).searchParams.get('date')).toBe(calendarDates.at(-2) ?? null);
      expect(await page.locator('.pswp, .lightbox-notice').count()).toBe(0);
      const first = page.locator('#day-photos a').first();
      await first.click();
      await checkLightbox(await first.getAttribute('href'));
    } finally {
      release();
    }
  },
);

test.skipIf(!dated.length)('日历灯箱脚本下载失败后仍可退出并用键盘切换首页', async () => {
  await page.route(photoModule, (route) => route.abort());
  await openCalendarDay();
  await page.locator('#day-photos a').first().click();
  await page.locator('#day-status:not(:empty)').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#day-dialog').waitFor({ state: 'hidden' });
  await page.locator('[data-hero-step]').first().press('ArrowRight');
  expect(await page.locator('[data-current]').textContent()).toBe('02');
});

test.skipIf(!dated.length)('日历隔离背景焦点，播放器单独处理 Esc，返回时恢复所选日期', async () => {
  await openCalendarDay();
  const back = page.locator('[data-open-calendar]');
  await back.focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(
      await page.evaluate(() => !!document.activeElement?.closest('main, header, .skip-link')),
    ).toBe(false);
  }
  expect(await page.evaluate(() => scrollY)).toBe(0);
  const toggle = page.locator('.player-toggle');
  await toggle.click();
  await toggle.press('Escape');
  expect(await page.locator('.player-panel').isVisible()).toBe(false);
  expect(await page.locator('#day-dialog').isVisible()).toBe(true);
  await back.click();
  await page.locator(`[data-date="${lastDate}"]:focus`).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-calendar-open]:focus').waitFor();
  expect(new URL(page.url()).hash).toBe('');
  expect(await page.locator('main').evaluate((main) => main.hasAttribute('inert'))).toBe(false);
});

test.skipIf(!dated.length)('日历后退与前进逐层恢复灯箱、当日、月历及首页', async () => {
  await openCalendarDay();
  expect(new URL(page.url()).searchParams.get('date')).toBe(lastDate);
  const links = page.locator('#day-photos a');
  const chosen = links.last();
  const src = await chosen.getAttribute('href');
  await chosen.click();
  await checkLightbox(src);
  const originalDialog = await page.locator('#day-dialog').elementHandle();
  await page.goBack();
  await page.locator('.pswp').waitFor({ state: 'detached' });
  expect(await originalDialog?.evaluate((dialog) => dialog.isConnected)).toBe(true);
  expect(await page.locator('#day-dialog').isVisible()).toBe(true);
  await page.goBack();
  await page.locator('#calendar-dialog[open]').waitFor();
  await page.goBack();
  await page.locator('#calendar-dialog').waitFor({ state: 'hidden' });
  await page.goForward();
  await page.locator('#calendar-dialog[open]').waitFor();
  await page.goForward();
  await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
  await page.goForward();
  await checkLightbox(src);
});

test.skipIf(calendarMonths.length < 2)(
  '日历快速跳月、跨月切日、直达链接和刷新保持一致',
  async () => {
    await home();
    await page.locator('[data-calendar-open]').click();
    const picker = page.locator('[data-month-picker]');
    await page.locator('[data-photo-month-prev]').click();
    expect(await picker.inputValue()).toBe(calendarMonths.at(-2) ?? '');
    await page.locator('[data-photo-month-next]').click();
    expect(await picker.inputValue()).toBe(calendarMonths.at(-1) ?? '');
    await picker.selectOption(calendarMonths[0]);
    const first = calendarDates[0];
    const firstButton = page.locator(`[data-date="${first}"]`);
    expect(await firstButton.getAttribute('aria-label')).toContain(
      `${dated.filter((r) => r.date === first).length} 张`,
    );
    await firstButton.click();
    expect(await page.locator('[data-day-prev]').isDisabled()).toBe(true);
    await page.locator('[data-day-next]').click();
    expect(new URL(page.url()).searchParams.get('date')).toBe(calendarDates[1]);
    await page.reload();
    await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
    expect(await page.locator('#day-dialog-meta').textContent()).toContain(calendarDates[1]);
    await page.locator('[data-day-prev]').click();
    await page.locator('[data-open-calendar]').click();
    await firstButton.waitFor();
    await page.goto(`/us/?date=${lastDate}`);
    await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
    expect(await page.locator('[data-day-next]').isDisabled()).toBe(true);
    await page.goBack();
    await page.locator('#calendar-dialog[open]').waitFor();
    await page.goto('/us/?date=2025-02-29');
    await page.locator('.hero.is-enhanced').waitFor();
    expect(await page.locator('dialog[open]').count()).toBe(0);
  },
);

const busiest = calendarDates.reduce(
  (a, b) =>
    dated.filter((p) => p.date === b).length > dated.filter((p) => p.date === a).length ? b : a,
  '',
);

function simulateConnection(connection: { effectiveType?: string; saveData?: boolean } | null) {
  return page.addInitScript((value) => {
    Object.defineProperty(navigator, 'connection', { configurable: true, value });
  }, connection);
}

// 单独标记灯箱地址，排除同一张照片已被轮播或高 DPR 网格使用的情况。
async function observePhotoRequests(day = false) {
  if (day) await openCalendarDay(busiest);
  else {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/us/albums/${bigAlbum?.slug}/`);
  }
  const links = page.locator(day ? '#day-photos a[data-pswp]' : '#album-photos a[data-pswp]');
  const start = (await links.nth(4).isVisible()) ? 4 : 5;
  const paths = await links.evaluateAll((items) =>
    items.map((item, index) => {
      const link = item as HTMLAnchorElement;
      link.href += `?viewer=${index}`;
      return link.pathname;
    }),
  );
  const requests: number[] = [];
  page.on('request', (req) => {
    const index = new URL(req.url()).searchParams.get('viewer');
    if (index !== null) requests.push(Number(index) - start);
  });
  const link = links.nth(start);
  await link.scrollIntoViewIfNeeded();
  return { start, link, links, requests, paths };
}

for (const day of [false, true]) {
  test.skipIf(day ? dated.filter((p) => p.date === busiest).length < 10 : !bigAlbum)(
    `自适应预加载 · ${day ? '当日照片在 2G 下' : '相册在省流量模式下'}只取当前大图，正反翻页不重复请求`,
    async () => {
      await simulateConnection(
        day ? { effectiveType: '2g' } : { saveData: true, effectiveType: '4g' },
      );
      const { start, link, requests, paths } = await observePhotoRequests(day);
      await link.click();
      await waitForViewer();
      await checkLightbox(paths[start]);
      expect(requests).toEqual([0]);
      expect(await link.getAttribute('data-astro-prefetch')).toBe('false');
      let previous = 0;
      for (const offset of [1, 2, 1, 0, -1]) {
        await turnPhoto(start + offset, offset > previous ? 'ArrowRight' : 'ArrowLeft');
        await checkLightbox(paths[start + offset]);
        previous = offset;
      }
      await page.keyboard.press('Escape');
      await page.locator('.pswp').waitFor({ state: 'detached' });
      expect(requests).toEqual([0, 1, 2, -1]);
    },
  );
}

test.skipIf(!bigAlbum)(
  '自适应预加载 · 网络信息不可用时保留默认范围，聚焦链接不预取 WebP',
  async () => {
    await simulateConnection(null);
    await page.clock.install();
    const { start, link, requests, paths } = await observePhotoRequests();
    await link.focus();
    await page.clock.fastForward(500);
    await link.press('Enter');
    await waitForViewer();
    await checkLightbox(paths[start]);
    await page.waitForFunction(() => {
      const viewer = window.pswp;
      return (
        viewer &&
        [-1, 1, 2].every(
          (offset) =>
            viewer.contentLoader.getContentByIndex(viewer.currIndex + offset)?.state === 'loaded',
        )
      );
    });
    await page.keyboard.press('Escape');
    await albumFocus();
    await page.clock.fastForward(500);
    expect(requests.sort((a, b) => a - b)).toEqual([-1, 0, 1, 2]);
    expect(await link.getAttribute('data-astro-prefetch')).toBe('false');
  },
);

test.skipIf(!bigAlbum)('自适应预加载 · 3G 等当前图成功后才沿翻页方向预取一张', async () => {
  await simulateConnection({ effectiveType: '3g' });
  const { start, link, requests, paths } = await observePhotoRequests();
  const release = await holdPhotos(new RegExp(`[?]viewer=${start}$`));
  try {
    await link.press('Enter');
    await waitForViewer();
    await page.locator('.pswp__item[aria-hidden="false"] img.pswp__img--placeholder').waitFor();
    expect(requests).toEqual([0]);
  } finally {
    release();
  }
  await checkLightbox(paths[start]);
  async function waitForNeighbor(offset: number) {
    await page.waitForFunction(
      (index) => window.pswp?.contentLoader.getContentByIndex(index)?.state === 'loaded',
      start + offset,
    );
  }
  await waitForNeighbor(1);
  expect(requests).toEqual([0, 1]);
  await turnPhoto(start + 1);
  await waitForNeighbor(2);
  await turnPhoto(start, 'ArrowLeft');
  await waitForNeighbor(-1);
  await turnPhoto(start - 1, 'ArrowLeft');
  await checkLightbox(paths[start - 1]);
  await waitForNeighbor(-2);
  expect(requests).toEqual([0, 1, 2, -1, -2]);
  // 一次跨过多张时也应按移动方向预取，避免把正向跳转判成反向。
  await page.evaluate((index) => window.pswp?.goTo(index), start + 4);
  await checkLightbox(paths[start + 4]);
  await waitForNeighbor(5);
  expect(requests.slice(-2)).toEqual([4, 5]);
});

test.skipIf(!bigAlbum)('自适应预加载 · 灯箱内网络切换后新请求按新的偏好加载', async () => {
  await simulateConnection({ effectiveType: '3g' });
  const { start, link, requests, paths } = await observePhotoRequests();
  const release = await holdPhotos(new RegExp(`[?]viewer=${start}$`));
  try {
    await link.press('Enter');
    await waitForViewer();
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
    });
  } finally {
    release();
  }
  await checkLightbox(paths[start]);
  await turnPhoto(start + 1);
  await checkLightbox(paths[start + 1]);
  expect(requests).toEqual([0, 1]);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'connection', { value: { effectiveType: '4g' } });
  });
  await turnPhoto(start + 2);
  await checkLightbox(paths[start + 2]);
  await page.waitForFunction(
    (index) => window.pswp?.contentLoader.getContentByIndex(index)?.state === 'loaded',
    start + 4,
  );
  expect(requests.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'connection', { value: { effectiveType: '2g' } });
  });
  await turnPhoto(start + 3);
  await turnPhoto(start + 4);
  await checkLightbox(paths[start + 4]);
  expect(requests).toHaveLength(5);
});

test.skipIf(!bigAlbum)('自适应预加载 · 省流量模式跨首尾按需加载，失败时只重试当前图', async () => {
  await simulateConnection({ saveData: true });
  const { start, links, requests, paths } = await observePhotoRequests();
  const last = paths.length - 1;
  const from = (await links.first().isVisible()) ? 0 : last;
  const to = from === 0 ? last : 0;
  await page.route(
    (url) => url.search === `?viewer=${to}`,
    (route) => route.abort(),
  );
  await links.nth(from).press('Enter');
  await waitForViewer();
  await checkLightbox(paths[from]);
  await turnPhoto(to, from === 0 ? 'ArrowLeft' : 'ArrowRight');
  const retry = page.getByRole('button', { name: '重新加载这张照片' });
  await retry.waitFor();
  await page.locator('.pswp__item[aria-hidden="false"] img.pswp__img--placeholder').waitFor();
  await retry.click();
  await checkLightbox(paths[to]);
  expect(requests).toEqual([from - start, to - start, to - start]);
  expect(await retry.isVisible()).toBe(false);
});

test.skipIf(!bigAlbum)('自适应预加载 · 3G 在当前大图返回前退出不会再取下一张', async () => {
  await simulateConnection({ effectiveType: '3g' });
  const { start, link, requests } = await observePhotoRequests();
  const pattern = new RegExp(`[?]viewer=${start}$`);
  const release = await holdPhotos(pattern);
  const done = Promise.withResolvers<void>();
  const finish = (req: Request) => {
    if (pattern.test(req.url())) done.resolve();
  };
  page.on('requestfinished', finish);
  page.on('requestfailed', finish);
  try {
    await link.press('Enter');
    await waitForViewer();
    await page.keyboard.press('Escape');
    await albumFocus();
  } finally {
    release();
  }
  await done.promise;
  expect(requests).toEqual([0]);
});

for (const detail of [false, true]) {
  test.skipIf(detail ? !bigAlbum : site.hero.slides.length < 3)(
    `自适应预加载 · ${detail ? '相册' : '首页'}弱网轮播只加载当前图，网络恢复后继续预取`,
    async () => {
      await simulateConnection({ effectiveType: detail ? 'slow-2g' : '3g' });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.clock.install();
      if (detail) await page.goto(`/us/albums/${bigAlbum?.slug}/`);
      else await home();
      const root = page.locator(detail ? '.detail__hero' : '.hero');
      const image = detail ? '.detail__hero-img' : '.hero-img';
      const current = root.locator(`.is-active ${image}`);
      const first = await current.getAttribute('src');
      expect(first).toBeTruthy();
      expect(await root.locator(`${image}[src]`).count()).toBe(1);
      await page
        .locator(detail ? '.detail__nav a' : '[data-calendar-open]')
        .first()
        .hover();
      const interval = Number(await root.getAttribute('data-interval'));
      await page.clock.fastForward(interval);
      expect(await current.getAttribute('src')).not.toBe(first);
      expect(await current.getAttribute('fetchpriority')).toBe('high');
      expect(await root.locator(`${image}[src]`).count()).toBe(2);
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'connection', { value: { effectiveType: '4g' } });
      });
      await page.clock.fastForward(interval);
      expect(await root.locator(`${image}[fetchpriority=low]`).count()).toBe(1);
    },
  );
}

for (const day of [false, true]) {
  test.skipIf(day ? dated.filter((p) => p.date === busiest).length < 2 : !bigAlbum)(
    `看图工具栏 · ${day ? '当日照片' : '相册'}只有一个返回入口，按顺序朗读、缩放和翻页`,
    async () => {
      if (day) await openCalendarDay(busiest);
      else {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`/us/albums/${bigAlbum?.slug}/`);
      }
      const links = page.locator(day ? '#day-photos a' : '#album-photos a');
      const total = await links.count();
      const start = (await links.first().isVisible()) ? 0 : 1;
      const link = links.nth(start);
      const caption = '旅途 <b>图注</b>';
      await link.evaluate((el, text) => el.setAttribute('data-caption', text), caption);
      await links.nth(start + 1).evaluate((el) => el.setAttribute('data-caption', '  '));
      await link.press('Enter');
      await waitForViewer();
      const dialog = page.getByRole('dialog', { name: day ? '当日照片大图' : '相册大图' });
      const backLabel = day ? '返回当日照片' : '返回相册';
      const button = (name: string) => dialog.getByRole('button', { name, exact: true });
      expect(await page.locator('.pswp__button--close').count()).toBe(0);
      expect(await button(backLabel).count()).toBe(1);
      expect(await button(backLabel).getAttribute('aria-keyshortcuts')).toBe('Escape');
      expect(await dialog.getByRole('button').count()).toBe(6);
      expect(await button('复制单张照片链接').count()).toBe(1);
      expect(await page.locator(day ? '#day-dialog[inert]' : 'main[inert]').count()).toBe(1);
      const status = dialog.getByRole('status').filter({ hasText: '共' });
      expect(await status.textContent()).toContain(`第 ${start + 1} 张，共 ${total} 张`);
      expect(await dialog.locator('.pswp__counter').innerText()).toBe(`${start + 1} / ${total}`);
      expect(await dialog.getByText(caption, { exact: true }).isVisible()).toBe(true);
      await page.keyboard.press('Tab');
      expect(await button(backLabel).evaluate((el) => el.matches(':focus-visible'))).toBe(true);
      await page.keyboard.press('Tab');
      const zoom = button('放大照片');
      expect(await zoom.getAttribute('aria-keyshortcuts')).toBe('Z');
      expect(await zoom.evaluate((el) => el.matches(':focus'))).toBe(true);
      await page.keyboard.press('Enter');
      await button('还原照片').waitFor();
      expect(await page.locator('.pswp--zoomed-in').count()).toBe(1);
      await page.keyboard.press('Enter');
      await zoom.waitFor();
      await page.keyboard.press('Tab');
      expect(await button('复制单张照片链接').evaluate((el) => el.matches(':focus'))).toBe(true);
      await page.keyboard.press('Tab');
      expect(await button('照片信息').evaluate((el) => el.matches(':focus'))).toBe(true);
      for (const name of ['上一张', '下一张']) {
        await page.keyboard.press('Tab');
        expect(await button(name).evaluate((el) => el.matches(':focus'))).toBe(true);
      }
      await page.keyboard.press('Enter');
      await page.waitForFunction((i) => window.pswp?.currIndex === i, start + 1);
      expect(await status.textContent()).toContain(`第 ${start + 2} 张，共 ${total} 张`);
      expect(await dialog.locator('.pswp__caption:visible').count()).toBe(0);
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
      await dialog.getByText(caption, { exact: true }).waitFor();
      await button(backLabel).click();
      await page.locator('.pswp').waitFor({ state: 'detached' });
      await page.waitForFunction((a) => a === document.activeElement, await link.elementHandle());
      expect(await link.evaluate((el) => !!el.closest('[inert]'))).toBe(false);
      if (day) {
        await page.waitForURL((url) => !url.searchParams.has('photo'));
        expect(await page.locator('#day-dialog[open]').isVisible()).toBe(true);
        expect(await page.locator('main[inert]').count()).toBe(1);
      }
    },
  );
}

const viewerButton = (name: string) =>
  page.locator('.pswp').getByRole('button', { name, exact: true });

async function openDesktopViewer() {
  await page.goto(`/us/albums/${bigAlbum?.slug}/`);
  await page.locator('.detail__open').press('Enter');
  await waitForViewer();
}

async function zoomRatio() {
  await page.waitForFunction(() => !window.pswp?.animations.activeAnimations.length);
  return page.evaluate(() => {
    const slide = window.pswp?.currSlide;
    if (!slide) throw Error('缺少当前照片');
    return slide.currZoomLevel / slide.zoomLevels.initial;
  });
}

for (const motion of ['reduce', 'no-preference'] as const) {
  test.skipIf(!bigAlbum)(`桌面看图 · ${motion} 加减、还原和翻页同步实际倍率`, async () => {
    await page.emulateMedia({ reducedMotion: motion });
    await openDesktopViewer();
    const fit = viewerButton('适应屏幕');
    expect(await fit.count()).toBe(1);
    expect(await fit.innerText()).toBe('100%');
    expect(await fit.getAttribute('aria-keyshortcuts')).toBe('0');
    const initial = await page.evaluate(() => window.pswp?.currIndex ?? -1);
    await page.keyboard.press('Shift+Equal');
    expect(await zoomRatio()).toBeCloseTo(1.25);
    expect(await fit.innerText()).toBe('125%');
    await viewerButton('逐级放大').click();
    expect(await zoomRatio()).toBeCloseTo(1.25 ** 2);
    await page.keyboard.press('-');
    expect(await zoomRatio()).toBeCloseTo(1.25);
    await viewerButton('逐级缩小').click();
    expect(await zoomRatio()).toBe(1);
    await page.keyboard.press('-');
    expect(await zoomRatio()).toBe(1);
    for (let i = 0; i < 10; i++) await page.keyboard.press('=');
    const max = await page.evaluate(() => {
      const levels = window.pswp?.currSlide?.zoomLevels;
      if (!levels) throw Error('缺少照片倍率');
      return levels.max / levels.initial;
    });
    expect(await zoomRatio()).toBe(max);
    expect(await fit.innerText()).toBe(`${Math.round(max * 100)}%`);
    await page.keyboard.press('0');
    expect(await zoomRatio()).toBe(1);
    await page.keyboard.press('z');
    const toggled = await zoomRatio();
    expect(toggled).toBeGreaterThan(1);
    expect(await fit.innerText()).toBe(`${Math.round(toggled * 100)}%`);
    await fit.click();
    expect(await zoomRatio()).toBe(1);
    await page.mouse.dblclick(640, 360);
    expect(await zoomRatio()).toBeCloseTo(toggled);
    await turnPhoto((initial + 1) % (await page.locator('#album-photos a').count()));
    expect(await zoomRatio()).toBe(1);
    expect(await fit.innerText()).toBe('100%');
  });
}

for (const day of [false, true]) {
  test.skipIf(day ? dated.filter((p) => p.date === busiest).length < 10 : !bigAlbum)(
    `桌面看图 · ${day ? '当日' : '相册'}按当前顺序跳转，保留省流量、分享、历史与焦点`,
    async () => {
      await simulateConnection({ saveData: true });
      const { start, links, link, paths, requests } = await observePhotoRequests(day);
      await page.setViewportSize({ width: 1440, height: 900 });
      await link.press('Enter');
      await waitForViewer();
      await checkLightbox(paths[start]);
      const length = await page.evaluate(() => history.length);
      const jump = viewerButton('按序号跳转');
      expect(await jump.count()).toBe(1);
      const field = page.getByRole('textbox', { name: '照片序号' });
      await jump.press('Enter');
      expect(await field.inputValue()).toBe(String(start + 1));
      expect(await field.evaluate((el) => el.matches(':focus'))).toBe(true);
      for (const value of ['', '0', '-1', '1.5', '1e1', String(paths.length + 1)]) {
        await field.fill(value);
        await field.press('Enter');
        expect(await field.getAttribute('aria-invalid')).toBe('true');
        expect(await page.locator('.pswp [role=alert]').innerText()).toContain(
          String(paths.length),
        );
        expect(await page.evaluate(() => window.pswp?.currIndex)).toBe(start);
      }
      const end = (await links.last().isVisible()) ? paths.length - 1 : 0;
      for (const i of [paths.length - 1 - end, end]) {
        if (!(await field.isVisible())) await jump.click();
        await field.fill(String(i + 1));
        if (i === end) await viewerButton('前往').click();
        else await field.press('Enter');
        await checkLightbox(paths[i]);
        expect(await field.isVisible()).toBe(false);
        expect(await jump.evaluate((el) => el.matches(':focus'))).toBe(true);
        expect(await page.locator('.pswp__counter').innerText()).toBe(`${i + 1} / ${paths.length}`);
        expect(new URL(page.url()).searchParams.get('photo')).toBe(
          await links.nth(i).getAttribute(day ? 'data-photo-id' : 'data-photo'),
        );
      }
      expect(requests).toEqual([0, paths.length - 1 - end - start, end - start]);
      expect(await page.evaluate(() => history.length)).toBe(length);
      await page.goBack();
      await page.locator('.pswp').waitFor({ state: 'detached' });
      await page.waitForFunction(
        (a) => a === document.activeElement,
        await links.nth(end).elementHandle(),
      );
      await page.goForward();
      await checkLightbox(paths[end]);
    },
  );
}

test.skipIf(!bigAlbum)('桌面看图 · 输入、播放器、组合键和其他弹窗不触发看图快捷键', async () => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined }),
  );
  await openDesktopViewer();
  const url = page.url();
  const unchanged = async () => {
    expect(await zoomRatio()).toBe(1);
    expect(page.url()).toBe(url);
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  };
  const type = async () => {
    for (const key of ['ArrowLeft', '0', '-', 'f', 'z', 'Shift+Equal'])
      await page.keyboard.press(key);
    await unchanged();
  };
  // 用可取消事件核实浏览器组合键未被 preventDefault，避免真的触发浏览器查找或缩放。
  expect(
    await page.evaluate(() =>
      [
        { key: 'f', metaKey: true },
        { key: 'f', ctrlKey: true },
        { key: '=', ctrlKey: true },
        { key: '-', altKey: true },
        { key: '+', metaKey: true },
        { key: '=', isComposing: true },
      ].every((init) =>
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            ...init,
          }),
        ),
      ),
    ),
  ).toBe(true);
  await unchanged();
  const jump = viewerButton('按序号跳转');
  await jump.press('Enter');
  const input = page.getByRole('textbox', { name: '照片序号' });
  await input.fill('');
  await type();
  expect(await input.inputValue()).toContain('0-fz');
  await page.keyboard.press('Escape');
  expect(await jump.evaluate((el) => el.matches(':focus'))).toBe(true);
  await viewerButton('复制单张照片链接').press('Enter');
  const copy = page.getByLabel('单张照片链接', { exact: true });
  await copy.waitFor();
  await type();
  await jump.click();
  expect(await copy.isVisible()).toBe(false);
  await infoButton().click();
  expect(await input.isVisible()).toBe(false);
  await page.keyboard.press('f');
  await page.keyboard.press('=');
  await unchanged();
  await jump.click();
  expect(await infoPanel().isVisible()).toBe(false);
  await page.keyboard.press('Escape');
  await page.locator('.player-toggle').press('Enter');
  await page.locator('[data-progress]').focus();
  await type();
  await page.keyboard.press('Escape');
  await type();
  await page.evaluate(() => {
    const overlay = document.createElement('dialog');
    overlay.innerHTML = '<button>确定</button>';
    document.body.append(overlay);
    overlay.showModal();
  });
  await type();
  await page.keyboard.press('Escape');
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  await unchanged();
});

test.skipIf(!bigAlbum)(
  '桌面看图 · 缩窄时关闭跳转并保留焦点，转回桌面和沉浸模式可继续操作',
  async () => {
    await openDesktopViewer();
    const jump = viewerButton('按序号跳转');
    await jump.click();
    await page.setViewportSize({ width: 900, height: 800 });
    await jump.waitFor({ state: 'hidden' });
    expect(await page.locator('.pswp__jump').isVisible()).toBe(false);
    expect(await page.locator('.pswp:focus').count()).toBe(1);
    await page.keyboard.press('f');
    await page.keyboard.press('=');
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    expect(await zoomRatio()).toBe(1);
    await page.setViewportSize({ width: 901, height: 800 });
    await jump.waitFor();
    await page.keyboard.press('Tab');
    expect(await viewerButton('返回相册').evaluate((el) => el.matches(':focus'))).toBe(true);
    await page.keyboard.press('Tab');
    expect(await jump.evaluate((el) => el.matches(':focus'))).toBe(true);
    await page.keyboard.press('Enter');
    await page.mouse.click(450, 400);
    await checkControls(false);
    expect(await page.locator('.pswp__jump').isVisible()).toBe(false);
    await page.keyboard.press('=');
    expect(await zoomRatio()).toBeCloseTo(1.25);
    await page.keyboard.press('Tab');
    await checkControls(true);
    expect(await viewerButton('适应屏幕').innerText()).toBe('125%');
    await page.setViewportSize({ width: 1920, height: 1200 });
    await page.waitForFunction(() => window.pswp?.viewportSize.x === 1920);
    expect(await zoomRatio()).toBeGreaterThanOrEqual(1);
  },
);

test.skipIf(!bigAlbum)('桌面看图 · 全屏按键和按钮、Esc 分层退出，关闭时释放全屏', async () => {
  await openDesktopViewer();
  const enter = viewerButton('进入全屏');
  const leave = viewerButton('退出全屏');
  const available = await page.evaluate(() => document.fullscreenEnabled);
  expect(await enter.count()).toBe(available ? 1 : 0);
  if (!available) return;
  expect(await enter.getAttribute('aria-keyshortcuts')).toBe('F');
  const url = page.url();
  await enter.press('Enter');
  await leave.waitFor();
  expect(
    await page.evaluate(() =>
      document.fullscreenElement?.contains(document.querySelector('[data-player]')),
    ),
  ).toBe(true);
  await page.locator('.player-toggle').click({ trial: true });
  await page.keyboard.press('f');
  await enter.waitFor();
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  expect(await enter.evaluate((el) => el.matches(':focus'))).toBe(true);
  await page.keyboard.press('f');
  await leave.waitFor();
  await page.keyboard.press('Escape');
  await enter.waitFor();
  expect(page.url()).toBe(url);
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  expect(await page.locator('.pswp :focus,.pswp:focus').count()).toBe(1);
  await page.keyboard.press('Escape');
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
  await page.locator('.detail__open').press('Enter');
  await waitForViewer();
  await enter.click();
  await leave.waitFor();
  await viewerButton('返回相册').click();
  await page.waitForFunction(() => !document.fullscreenElement);
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
  await page.keyboard.press('f');
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});

test.skipIf(!bigAlbum)('桌面看图 · 跳回隐藏封面后返回首图，保留地址和网格顺序', async () => {
  await page.goto(`/us/albums/${bigAlbum?.slug}/`);
  const links = page.locator('#album-photos a[data-pswp]');
  const order = () => links.evaluateAll((nodes) => nodes.map((el) => el.getAttribute('href')));
  const before = await order();
  const cover = await links.evaluateAll((nodes) =>
    nodes.findIndex((el) => !!el.closest('[hidden]')),
  );
  expect(cover).toBeGreaterThanOrEqual(0);
  const url = page.url();
  await links.nth((cover + 12) % before.length).press('Enter');
  await waitForViewer();
  await viewerButton('按序号跳转').click();
  await page.keyboard.type(String(cover + 1));
  await page.keyboard.press('Tab');
  expect(await viewerButton('前往').evaluate((el) => el.matches(':focus'))).toBe(true);
  await page.keyboard.press('Enter');
  await checkLightbox(before[cover]);
  await page.keyboard.press('Escape');
  await page.waitForURL(url);
  expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
  expect((await order()).every((path, i) => path === before[i])).toBe(true);
  await page.keyboard.press('Enter');
  await checkLightbox(before[cover]);
});

test.skipIf(dated.filter((row) => row.date === busiest).length < 2 || !audioManifest.tracks.length)(
  '桌面看图 · 当日全屏中音乐不断，外部退出和后退保持焦点与层级',
  async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(`/us/?date=${busiest}`);
    await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
    await page.locator('[data-quick]').click();
    await waitForMusic();
    const audio = await page.locator('audio').elementHandle();
    const links = page.locator('#day-photos a[data-pswp]');
    await links.first().press('Enter');
    await waitForViewer();
    if (await page.evaluate(() => document.fullscreenEnabled)) {
      await page.keyboard.press('f');
      await viewerButton('退出全屏').waitFor();
      await page.locator('.player-toggle').press('Enter');
      await page.locator('[data-progress]').press('f');
      expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(true);
      await page.locator('.player-toggle').press('Enter');
      await viewerButton('退出全屏').focus();
      await page.evaluate(() => document.exitFullscreen());
      await viewerButton('进入全屏').waitFor();
      expect(await viewerButton('进入全屏').evaluate((el) => el.matches(':focus'))).toBe(true);
      await page.keyboard.press('Enter');
      await viewerButton('退出全屏').waitFor();
    }
    await turnPhoto(1);
    await page.goBack();
    await page.locator('.pswp').waitFor({ state: 'detached' });
    await page.waitForFunction(() => !document.fullscreenElement);
    await page.locator('#day-photos a:focus').waitFor();
    expect(await links.nth(1).evaluate((el) => el.matches(':focus'))).toBe(true);
    expect(
      await page.evaluate(
        (el) =>
          el === document.querySelector('audio') && el instanceof HTMLAudioElement && !el.paused,
        audio,
      ),
    ).toBe(true);
    await page.goBack();
    await page.locator('#calendar-dialog[open]').waitFor();
  },
);

for (const mode of ['不支持', '拒绝', '此前已全屏', '迟到'] as const) {
  test.skipIf(!bigAlbum)(`桌面看图 · 全屏${mode}时安全退出，保留其他查看操作`, async () => {
    await page.addInitScript((mode) => {
      let current: Element | null = null;
      if (mode === '此前已全屏')
        document.addEventListener('DOMContentLoaded', () => {
          current = document.documentElement;
        });
      Object.defineProperties(document, {
        fullscreenEnabled: { value: mode !== '不支持' },
        fullscreenElement: { get: () => current },
        exitFullscreen: {
          value: async () => {
            document.body.dataset.exited = '1';
            current = null;
            document.dispatchEvent(new Event('fullscreenchange'));
          },
        },
      });
      Object.defineProperty(Element.prototype, 'requestFullscreen', {
        value: async function (this: Element) {
          document.body.dataset.requested = '1';
          if (mode !== '迟到') throw new DOMException('denied', 'NotAllowedError');
          await new Promise((resolve) =>
            document.addEventListener('allow-fullscreen', resolve, { once: true }),
          );
          current = this;
          document.dispatchEvent(new Event('fullscreenchange'));
        },
      });
    }, mode);
    await openDesktopViewer();
    const enter = viewerButton('进入全屏');
    const canRequest = mode === '拒绝' || mode === '迟到';
    expect(await enter.count()).toBe(Number(canRequest));
    await page.keyboard.press('f');
    expect(await page.locator('body[data-requested]').count()).toBe(Number(canRequest));
    if (mode === '拒绝') {
      await enter.waitFor({ state: 'hidden' });
      expect(await page.getByText('浏览器未允许全屏').isVisible()).toBe(true);
    }
    await page.keyboard.press('=');
    expect(await zoomRatio()).toBeCloseTo(1.25);
    await viewerButton('返回相册').click();
    expect(await albumFocus()).toEqual({ index: 'hero', visible: true });
    if (mode === '迟到')
      await page.evaluate(() => document.dispatchEvent(new Event('allow-fullscreen')));
    expect(await page.locator('body[data-exited]').count()).toBe(Number(mode === '迟到'));
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(mode === '此前已全屏');
  });
}

for (const motion of ['reduce', 'no-preference'] as const) {
  test.skipIf(!dated.length)(
    `看图工具栏 · ${motion} 窄屏、横屏和安全区内控件能命中且互不遮挡`,
    async () => {
      await page.emulateMedia({ reducedMotion: motion });
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'clipboard', { value: undefined }),
      );
      await openCalendarDay(busiest);
      const link = page.locator('#day-photos a').first();
      await link.evaluate((el) => el.setAttribute('data-caption', '旅行图注'.repeat(25)));
      await link.click();
      await waitForViewer();
      await page.locator('.pswp__button--copy-photo').click();
      await page.locator('.calendar-share input').waitFor();
      // 同时模拟三位数页码、很长的图注和被浏览器拦截的自动播放。
      await page.locator('.pswp__counter').evaluate((el) => (el.textContent = '245 / 245'));
      await page.locator('.player-hint').evaluate((el) => el.removeAttribute('hidden'));
      for (const info of [false, true]) {
        if (info) {
          await infoButton().click();
          await infoPanel().waitFor();
        }
        for (const [width, height] of [
          [320, 568],
          [390, 844],
          [568, 320],
          [600, 800],
          [601, 860],
          [900, 900],
          [901, 800],
          [915, 412],
          [1440, 900],
        ]) {
          await page.setViewportSize({ width, height });
          await page.waitForFunction(() => window.pswp?.viewportSize.x === innerWidth);
          const failures = await page.evaluate(async () => {
            const landscape = innerWidth > innerHeight;
            const side = landscape ? 48 : 0;
            const top = landscape ? 0 : 40;
            const bottom = 26;
            for (const [key, value] of Object.entries({ left: side, right: side, top, bottom }))
              document.documentElement.style.setProperty(`--viewer-safe-${key}`, `${value}px`);
            await new Promise(requestAnimationFrame);
            const nodes = [
              ...document.querySelectorAll<HTMLElement>(
                '.pswp button, .pswp__counter, .pswp__caption, .calendar-share, .pswp__info, .player-quick, .player-toggle, .player-hint',
              ),
            ].filter((el) => el.getClientRects().length);
            const errors: string[] = [];
            const info = document.querySelector<HTMLElement>('.pswp__info:not([hidden])');
            if (info && (info.clientWidth < info.scrollWidth || info.clientHeight < 44))
              errors.push('信息区溢出或无法阅读');
            const extra = innerWidth > 900 ? 4 + Number(document.fullscreenEnabled) : 0;
            if (nodes.length !== 12 + extra) errors.push('缺少预期控件');
            for (const [i, node] of nodes.entries()) {
              const r = node.getBoundingClientRect();
              const name = node.className;
              if (
                r.top < top ||
                r.bottom > innerHeight - bottom ||
                r.left < side ||
                r.right > innerWidth - side
              )
                errors.push(`${name} 超出安全区`);
              if (node.matches('button')) {
                if (r.width < 44 || r.height < 44) errors.push(`${name} 命中区过小`);
                if (
                  !node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
                )
                  errors.push(`${name} 无法命中`);
              }
              for (const other of nodes.slice(i + 1)) {
                const b = other.getBoundingClientRect();
                if (b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top)
                  errors.push(`${name} 与 ${other.className} 重叠`);
              }
            }
            return errors;
          });
          expect(failures, `${width}×${height}`).toEqual([]);
        }
      }
    },
  );
}
test.skipIf(dated.filter((row) => row.date === busiest).length < 12)(
  '日历弹窗预览范围、吸顶工具栏和右栏切回单列',
  async () => {
    await openCalendarDay(busiest);
    const dialog = page.locator('#day-dialog');
    // 把原先未准备的远处照片精确移到弹窗下沿外 200px，与素材的纵横比无关。
    const candidate = dialog.locator('img').nth(7);
    expect(await candidate.getAttribute('src')).toBeNull();
    await candidate.evaluate((img) => {
      const d = img.closest('dialog');
      if (!d) throw new Error('缺少日历滚动容器');
      d.scrollTop += img.getBoundingClientRect().top - d.getBoundingClientRect().bottom - 200;
    });
    await page.waitForFunction(() =>
      document.querySelectorAll('#day-photos img')[7]?.hasAttribute('src'),
    );
    expect(
      await candidate.evaluate((img) => {
        const delta =
          img.getBoundingClientRect().top -
          (img.closest('dialog')?.getBoundingClientRect().bottom ?? 0);
        return delta > 190 && delta < 210 && img.parentElement?.style.backgroundImage !== '';
      }),
    ).toBe(true);
    expect(await dialog.locator('img').last().getAttribute('src')).toBeNull();
    await dialog.locator('[data-view="overview"]').click();
    await dialog.evaluate((d) => (d.scrollTop = d.scrollHeight / 2));
    await page.waitForFunction(() => (document.querySelector('#day-dialog')?.scrollTop ?? 0) > 0);
    const links = dialog.locator('a[data-pswp]');
    const index = await links.evaluateAll((links) =>
      links.findIndex((link) => {
        const rect = link.getBoundingClientRect();
        return rect.left > innerWidth / 2 && rect.top > 180 && rect.bottom < innerHeight - 110;
      }),
    );
    expect(index).toBeGreaterThanOrEqual(0);
    const chosen = links.nth(index);
    await chosen.click();
    await checkLightbox(await chosen.getAttribute('href'));
    await page.keyboard.press('Escape');
    await page.locator('.pswp').waitFor({ state: 'detached' });
    expect(
      await dialog.locator('[data-open-calendar]').evaluate((b) => b.getBoundingClientRect().top),
    ).toBeGreaterThan(0);
    await dialog.locator('[data-view="large"]').click();
    expect(
      await chosen.evaluate((link) => {
        const r = link.getBoundingClientRect();
        return r.top < innerHeight - 50 && r.bottom > 180;
      }),
    ).toBe(true);
  },
);

test.skipIf(!dated.length)('日历复制干净的分享地址，剪贴板不可用时仍可手动复制', async () => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (document.body.dataset.copied) throw new Error('clipboard unavailable');
          document.body.dataset.copied = text;
        },
      },
    });
  });
  await page.goto('/us/?ref=home#calendar');
  await page.locator('#calendar-dialog[open]').waitFor();
  await page.locator('.calendar-day--has').last().click();
  const button = page.locator('[data-copy-day]');
  const expected = new URL(`/us/?date=${lastDate}`, page.url()).href;
  await button.click();
  expect(await page.locator('body').getAttribute('data-copied')).toBe(expected);
  await button.click();
  const field = page.locator('#day-share');
  await field.waitFor();
  expect(await field.inputValue()).toBe(expected);
  await page.locator('#day-dialog [data-close-dialog]').click();
  await page.locator('#day-dialog').waitFor({ state: 'hidden' });
  expect(new URL(page.url()).search).toBe('?ref=home');
});

test.skipIf(!dated.length || site.hero.slides.length < 2)(
  '日历与当日照片打开期间暂停首页自动翻页，关闭后悬停仍暂停，移开恢复',
  async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.clock.install();
    await home();
    const trigger = page.locator('[data-calendar-open]');
    await trigger.click();
    await page.locator('#calendar-dialog[open]').waitFor();
    const index = page.locator('[data-current]');
    const original = await index.textContent();
    await page.clock.fastForward(site.hero.intervalMs + 100);
    expect(await index.textContent()).toBe(original);
    await page.locator('.calendar-day--has').last().click();
    await page.locator('#day-dialog[open]').waitFor();
    await page.clock.fastForward(site.hero.intervalMs + 100);
    expect(await index.textContent()).toBe(original);
    await page.keyboard.press('Escape');
    await page.locator('#day-dialog').waitFor({ state: 'hidden' });
    // 日期按钮下方是轮播，关闭后指针可能仍悬停在轮播上。分别验证悬停和移开。
    await page.locator('.hero').hover();
    await page.clock.fastForward(site.hero.intervalMs + 100);
    expect(await index.textContent()).toBe(original);
    await trigger.hover();
    await page.clock.fastForward(site.hero.intervalMs + 100);
    expect(await index.textContent()).not.toBe(original);
  },
);

test('月历日期区只有一个 Tab 焦点，方向键跨月、跨周，回车打开', async () => {
  await page.goto('/us/?date=2024-03-01');
  await page.locator('[data-open-calendar]').click();
  const current = page.locator('#calendar-days button:focus');
  await current.waitFor();
  expect(await page.locator('#calendar-days [tabindex="0"]').count()).toBe(1);
  await page.keyboard.press('ArrowLeft');
  expect(await current.getAttribute('data-date')).toBe('2024-02-29');
  await page.keyboard.press('ArrowDown');
  expect(await current.getAttribute('data-date')).toBe('2024-03-07');
  await page.keyboard.press('Home');
  expect(await current.getAttribute('data-date')).toBe('2024-03-04');
  await page.keyboard.press('Enter');
  await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
  expect(new URL(page.url()).searchParams.get('date')).toBe('2024-03-04');
});

test.skipIf(dated.filter((row) => row.date === busiest).length < 8 || !audioManifest.tracks.length)(
  '日历灯箱中的播放器单独接收方向键与 Esc',
  async () => {
    await openCalendarDay(busiest);
    await page.locator('#day-photos a').first().click();
    await waitForViewer();
    await page.locator('.player-toggle').click();
    await page.locator('[data-play]').click();
    await waitForMusic();
    await page.locator('[data-play]').click();
    const time = () => page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0);
    const start = await time();
    await page.locator('[data-progress]').press('ArrowRight');
    expect(await time()).toBeCloseTo(start + 5, 1);
    expect(await page.evaluate(() => window.pswp?.currIndex)).toBe(0);
    await page.keyboard.press('Escape');
    expect(await page.locator('.player-panel').isVisible()).toBe(false);
    expect(await page.locator('.pswp--open').isVisible()).toBe(true);
    await page.keyboard.press('Escape');
    await page.locator('.pswp').waitFor({ state: 'detached' });
    expect(await page.locator('#day-dialog').isVisible()).toBe(true);
  },
);

test.skipIf(dated.filter((row) => row.date === busiest).length < 12 || calendarDates.length < 2)(
  '日历连续看图后跟随最后一张，切日与前进恢复照片位置',
  async () => {
    await openCalendarDay(busiest);
    const links = page.locator('#day-photos a');
    await links.nth(1).press('Enter');
    await waitForViewer();
    for (let i = 2; i <= 7; i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction((i) => window.pswp?.currIndex === i, i);
    }
    const visible = (i: number) =>
      links.nth(i).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.top < (el.closest('dialog')?.getBoundingClientRect().bottom ?? 0) &&
          r.bottom > (document.querySelector('.day-toolbar')?.getBoundingClientRect().bottom ?? 0)
        );
      });
    await page.keyboard.press('Escape');
    await page.locator('.pswp').waitFor({ state: 'detached' });
    await page.locator('#day-photos a:focus').waitFor();
    expect(await links.nth(7).evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await visible(7)).toBe(true);
    const target = Math.floor((await links.count()) / 2);
    await links.nth(target).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const direction = busiest === lastDate ? 'prev' : 'next';
    await page.locator(`[data-day-${direction}]`).click();
    await page.locator(direction === 'prev' ? '[data-day-next]' : '[data-day-prev]').click();
    await page.locator('#day-dialog[aria-busy=false]').waitFor();
    expect(await visible(target)).toBe(true);
    await page.goBack();
    await page.locator('#calendar-dialog[open]').waitFor();
    await page.goForward();
    await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
    expect(await visible(target)).toBe(true);
  },
);

test.skipIf(!dated.length)('月历有图日期展示缩略图，当日进度和相册链接跟随所选照片', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await home();
  await page.locator('[data-calendar-open]').click();
  const preview = page.locator('.calendar-day--has img').first();
  await preview.evaluate((img: HTMLImageElement) => img.decode());
  expect(await preview.getAttribute('src')).toContain('-thumb.webp');
  expect(await page.locator('.calendar-day:not(.calendar-day--has) img').count()).toBe(0);
  await page.locator('[data-month-picker]').selectOption(busiest.slice(0, 7));
  await page.locator(`[data-date="${busiest}"]`).click();
  const links = page.locator('#day-photos a');
  const count = dated.filter((row) => row.date === busiest).length;
  const n = Math.floor(count / 2);
  await links.nth(n).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForFunction(
    (expected) => document.querySelector('[data-day-progress]')?.textContent === expected,
    `${n + 1} / ${count}`,
  );
  const src = await links.nth(n).getAttribute('href');
  await page.locator('[data-day-album]').click();
  await page.locator('#album-gallery').waitFor();
  expect(await page.locator('.detail__hero-slide.is-active').getAttribute('data-large')).toBe(src);
  await page.goBack();
  await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
  await page.waitForFunction(
    (expected) => document.querySelector('[data-day-progress]')?.textContent === expected,
    `${n + 1} / ${count}`,
  );
});

test.skipIf(!dated.length)('日历单张分享支持直达、刷新、手动复制，失效时留在当日', async () => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          if (document.body.dataset.copied) throw Error('denied');
          document.body.dataset.copied = text;
        },
      },
    });
  });
  await openCalendarDay(busiest);
  const link = page.locator('#day-photos a').last();
  const src = await link.getAttribute('href');
  const id = await link.getAttribute('data-photo-id');
  await link.click();
  await checkLightbox(src);
  const copy = page.getByRole('button', { name: '复制单张照片链接' });
  await copy.click();
  const url = new URL(`/us/?date=${busiest}&photo=${id}`, page.url()).href;
  expect(await page.locator('body').getAttribute('data-copied')).toBe(url);
  await copy.click();
  const field = page.getByLabel('单张照片链接', { exact: true });
  expect(await field.inputValue()).toBe(url);
  await field.press('ArrowLeft');
  expect(page.url()).toBe(url);
  await page.keyboard.press('Escape');
  expect(await field.isVisible()).toBe(false);
  expect(await page.locator('.pswp--open').isVisible()).toBe(true);
  expect(await copy.evaluate((el) => el.matches(':focus'))).toBe(true);
  await page.keyboard.press('Enter');
  await field.waitFor();
  await page.mouse.click(195, 422);
  await checkControls(false);
  expect(await field.isVisible()).toBe(false);
  await page.keyboard.press('Tab');
  expect(await page.locator('.pswp__button--back:focus').count()).toBe(1);
  expect(page.url()).toBe(url);
  await page.goto('/us/');
  await page.goto(url);
  await checkLightbox(src);
  await page.reload();
  await checkLightbox(src);
  await page.goBack();
  await page.locator('.pswp').waitFor({ state: 'detached' });
  expect(new URL(page.url()).searchParams.has('photo')).toBe(false);
  expect(await page.locator('#day-dialog').isVisible()).toBe(true);
  await page.goBack();
  await page.locator('#calendar-dialog[open]').waitFor();
  await page.goto(`/us/?date=${busiest}&photo=removed`);
  await page.waitForURL(
    (url) => url.searchParams.get('date') === busiest && !url.searchParams.has('photo'),
  );
  await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
  expect(await page.locator('.pswp').count()).toBe(0);
});

const noDates = albums.flatMap((album) =>
  album.photos.flatMap((photo) => {
    const media = photoMedia(album.slug, photo.file);
    return media && !media.date ? [`/us/${media.large}`] : [];
  }),
);
const infoButton = () => page.getByRole('button', { name: '照片信息', exact: true });
const infoPanel = () => page.getByRole('region', { name: '照片信息' });

test.skipIf(!bigAlbum)(
  '照片信息 · 展示尺寸与清单一致，翻页更新，图注和画面描述分开显示',
  async () => {
    if (!bigAlbum) return;
    await page.goto(`/us/albums/${bigAlbum.slug}/`);
    const links = page.locator('#album-photos a[data-pswp]');
    const start = (await links.nth(3).isVisible()) && (await links.nth(5).isVisible()) ? 3 : 4;
    const first = links.nth(start);
    const file = await first.getAttribute('data-photo');
    const media = photoMedia(bigAlbum.slug, file ?? '');
    if (!media) throw Error('缺少媒体清单');
    await first.evaluate((link) => {
      link.setAttribute('data-alt', '一片蓝色 <海>');
      link.setAttribute('data-caption', '  海边 <b>黄昏</b>  ');
    });
    await links.nth(start + 1).evaluate((link) => {
      link.removeAttribute('data-alt');
      link.setAttribute('data-caption', '只有图注');
      link.setAttribute('data-date', '2025-02-29');
    });
    await links.nth(start + 2).evaluate((link) => {
      link.setAttribute('data-alt', '只有描述');
      link.setAttribute('data-caption', '   ');
      link.removeAttribute('data-date');
    });
    await first.press('Enter');
    await waitForViewer();
    expect(await infoButton().count()).toBe(1);
    expect(await infoButton().getAttribute('aria-expanded')).toBe('false');
    expect(await infoPanel().count()).toBe(0);
    const url = page.url();
    await infoButton().press('Enter');
    const panel = infoPanel();
    expect(await infoButton().getAttribute('aria-expanded')).toBe('true');
    expect(await infoButton().getAttribute('aria-controls')).toBe(await panel.getAttribute('id'));
    expect(await panel.evaluate((el) => el.matches(':focus'))).toBe(true);
    const value = (label: string) => panel.locator('dt').filter({ hasText: label }).locator('+ dd');
    expect(await value('所属相册').textContent()).toBe(bigAlbum.title);
    expect(await value('展示尺寸').textContent()).toBe(`${media.width} × ${media.height} 像素`);
    expect(await panel.getByText(/原图|原始/).count()).toBe(0);
    expect(await value('图注').textContent()).toBe('海边 <b>黄昏</b>');
    expect(await value('画面描述').textContent()).toBe('一片蓝色 <海>');
    expect(await panel.locator('b').count()).toBe(0);
    expect(page.url() === url).toBe(true);
    await turnPhoto(start + 1);
    expect(await value('画面描述').count()).toBe(0);
    expect(await value('图注').textContent()).toBe('只有图注');
    expect(await panel.locator('a,time').count()).toBe(0);
    await turnPhoto(start + 2);
    expect(await value('画面描述').textContent()).toBe('只有描述');
    expect(await value('图注').count()).toBe(0);
    expect(await panel.locator('a,time').count()).toBe(0);
    expect(await page.locator('#viewer-position').textContent()).toContain(`第 ${start + 3} 张`);
    await page.keyboard.press('Escape');
    expect(await panel.count()).toBe(0);
    expect(await infoButton().evaluate((el) => el.matches(':focus'))).toBe(true);
    await page.keyboard.press('Escape');
    expect(await albumFocus()).toEqual({ index: start + 2, visible: true });
  },
);

test.skipIf(!dated.length)(
  '照片信息 · 从相册进入拍摄日，后退仍能回到原照片，音乐连续',
  async () => {
    const entry = dated[0];
    const album = albums.find((a) =>
      a.photos.some((p) => `/us/${photoMedia(a.slug, p.file)?.large}` === entry.src),
    );
    if (!album) throw Error('缺少拍摄日');
    await page.setViewportSize({ width: 390, height: 844 });
    let calendarRequests = 0;
    page.on('request', (request) => {
      if (request.url().includes('/calendar/')) calendarRequests++;
    });
    await page.goto(`/us/albums/${album.slug}/`);
    await play();
    await page.keyboard.press('Escape');
    const audio = await page.locator('audio').elementHandle();
    const link = page.locator(`#album-photos a[href="${entry.src}"]`);
    const origin = (await link.isVisible()) ? link : page.locator('.detail__open');
    await origin.press('Enter');
    await checkLightbox(entry.src);
    const url = page.url();
    expect(await infoButton().count()).toBe(1);
    await infoButton().press('Enter');
    expect(await page.locator('.player-panel').isHidden()).toBe(true);
    const day = infoPanel().getByRole('link', { name: /查看当日照片/ });
    expect(await infoPanel().locator('time').getAttribute('datetime')).toBe(entry.date);
    expect(await day.getAttribute('href')).toBe(`/us/?date=${entry.date}`);
    expect(calendarRequests).toBe(0);
    await page.keyboard.press('Tab');
    expect(await day.evaluate((el) => el.matches(':focus'))).toBe(true);
    await page.keyboard.press('Enter');
    await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
    expect(new URL(page.url()).search).toBe(`?date=${entry.date}`);
    expect(await page.locator('.pswp').count()).toBe(0);
    expect(await page.locator(`#day-photos a[href="${entry.src}"]`).count()).toBe(1);
    await page.goBack();
    await page.locator('#calendar-dialog[open]').waitFor();
    await page.goBack();
    await page.locator('#calendar-dialog').waitFor({ state: 'hidden' });
    await page.goBack();
    await checkLightbox(entry.src);
    expect(page.url() === url).toBe(true);
    expect(
      await page.evaluate(
        (el) =>
          el === document.querySelector('audio') && el instanceof HTMLAudioElement && !el.paused,
        audio,
      ),
    ).toBe(true);
    await page.keyboard.press('Escape');
    await page.locator('.pswp').waitFor({ state: 'detached' });
    expect(await origin.evaluate((el) => el.matches(':focus'))).toBe(true);
  },
);

for (const undated of [false, true]) {
  test.skipIf(undated ? !noDates.length : !dated.length)(
    `照片信息 · 日历${undated ? '未标记日期不显示日历入口' : '当日入口回到原位置，不重复入栈'}`,
    async () => {
      const date = undated ? 'undated' : busiest;
      await page.goto(`/us/?date=${date}`);
      await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
      const links = page.locator('#day-photos a');
      const last = links.last();
      const src = await last.getAttribute('href');
      const album = albums.find((a) =>
        a.photos.some((p) => `/us/${photoMedia(a.slug, p.file)?.large}` === src),
      );
      if (!album) throw Error('找不到照片所在的相册');
      await last.click();
      await waitForViewer();
      const length = await page.evaluate(() => history.length);
      expect(await infoButton().count()).toBe(1);
      await infoButton().click();
      const panel = infoPanel();
      expect(await panel.getByText(album.title, { exact: true }).count()).toBe(1);
      expect(await panel.getByText('展示尺寸').count()).toBe(1);
      if (undated) {
        expect(await panel.locator('a, time').count()).toBe(0);
        expect(await panel.getByText('拍摄日期').count()).toBe(0);
        await infoButton().click();
        await page.keyboard.press('Escape');
      } else {
        expect(await panel.locator('time').textContent()).toBe(date);
        await panel.getByRole('link', { name: /查看当日照片/ }).click();
      }
      await page.locator('.pswp').waitFor({ state: 'detached' });
      await page.locator('#day-photos a:focus').waitFor();
      expect(await last.evaluate((el) => el.matches(':focus'))).toBe(true);
      expect(await page.evaluate(() => history.length)).toBe(length);
      await page.goBack();
      await page.locator('#calendar-dialog[open]').waitFor();
    },
  );
}

test.skipIf(!bigAlbum)('照片信息 · 短横屏大图失败时仍可滚动长图注、分享和重试', async () => {
  if (!bigAlbum) return;
  await page.setViewportSize({ width: 568, height: 320 });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined }),
  );
  await page.goto(`/us/albums/${bigAlbum.slug}/`);
  const link = page.locator('.detail__item:not([hidden]) a').nth(2);
  const src = await link.getAttribute('href');
  await link.evaluate((el: HTMLAnchorElement) => {
    el.href += '?simulate-error=1';
    el.dataset.caption = '一段很长的图注'.repeat(60);
    el.dataset.date = '2024-02-29';
    document.documentElement.style.setProperty('--viewer-safe-bottom', '26px');
  });
  await page.route(/simulate-error=1$/, (route) => route.abort(), { times: 1 });
  await link.press('Enter');
  await waitForViewer();
  const retry = page.getByRole('button', { name: '重新加载这张照片' });
  await retry.waitFor();
  const clear = async () => {
    const rect = await page.locator('.lightbox-notice').boundingBox();
    const details = await page.locator('.pswp__info:visible,.calendar-share:visible').boundingBox();
    if (!rect || !details) throw Error('缺少重试或当前面板');
    expect(details.y + details.height).toBeLessThan(rect.y);
    expect(rect.y + rect.height).toBeLessThanOrEqual(320 - 26);
    await retry.click({ trial: true });
  };
  await infoButton().click();
  await clear();
  const panel = infoPanel();
  const top = await page.evaluate(() => scrollY);
  await panel.hover();
  await page.mouse.wheel(0, 240);
  await page.waitForFunction(() => (document.querySelector('.pswp__info')?.scrollTop ?? 0) > 0);
  expect(await page.evaluate(() => scrollY)).toBe(top);
  await page.keyboard.press('Tab');
  const day = panel.getByRole('link', { name: /查看当日照片/ });
  expect(await day.evaluate((el) => el.matches(':focus'))).toBe(true);
  await day.click({ trial: true });
  await page.locator('.pswp__button--copy-photo').click();
  await page.locator('.calendar-share input').waitFor();
  await clear();
  await retry.click();
  await checkLightbox(src);
  expect(await retry.isVisible()).toBe(false);
});

test.skipIf(!multiPhotoAlbum)('照片信息 · 收起控件同步收起信息，手动复制与信息互斥', async () => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined }),
  );
  await openAlbumViewer();
  expect(await infoButton().count()).toBe(1);
  await infoButton().click();
  const copy = page.getByRole('button', { name: '复制单张照片链接' });
  const field = page.getByLabel('单张照片链接', { exact: true });
  await copy.click();
  expect(await infoPanel().count()).toBe(0);
  expect(await field.isVisible()).toBe(true);
  await infoButton().click();
  expect(await field.isVisible()).toBe(false);
  expect(await infoPanel().isVisible()).toBe(true);
  await page.mouse.click(195, 600);
  await checkControls(false);
  expect(await infoPanel().count()).toBe(0);
  await page.keyboard.press('Tab');
  expect(await infoButton().getAttribute('aria-expanded')).toBe('false');
  expect(await page.locator('.pswp__button--back:focus').count()).toBe(1);
});

test.skipIf(!dated.length)('日历时间线按年月倒序，返回保持位置，最近拍摄日直达', async () => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/us/#calendar');
  const calendar = page.locator('#calendar-dialog[open]');
  await calendar.locator('[data-calendar-view=timeline]').click();
  const buttons = calendar.locator('.calendar-timeline button');
  expect(await buttons.evaluateAll((els) => els.map((el) => el.getAttribute('data-date')))).toEqual(
    [...calendarDates].reverse(),
  );
  expect(await calendar.locator('.calendar-timeline h3').count()).toBe(calendarMonths.length);
  const first = buttons.last();
  await first.scrollIntoViewIfNeeded();
  const y = await calendar.evaluate((el) => el.scrollTop);
  await first.click();
  await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
  await page.goBack();
  await calendar.waitFor();
  expect(await first.evaluate((el) => el === document.activeElement)).toBe(true);
  expect(await calendar.evaluate((el) => el.scrollTop)).toBeCloseTo(y, 0);
  await calendar.locator('[data-latest-day]').click();
  await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
  expect(new URL(page.url()).searchParams.get('date')).toBe(lastDate);
  await page.locator('[data-open-calendar]').click();
  await buttons.first().waitFor();
  await calendar.locator('[data-calendar-view=month]').click();
  await calendar.locator('.calendar-day--has').first().waitFor();
  expect(await calendar.locator('[data-month-picker]').inputValue()).toBe(lastDate.slice(0, 7));
});

test.skipIf(!noDates.length)(
  '日历未标记日期组只收录缺少拍摄日的照片，支持直达、看图和返回',
  async () => {
    await page.goto('/us/#calendar');
    const button = page.locator('[data-undated]');
    await button.click();
    const links = page.locator('#day-photos a');
    await links.first().waitFor();
    expect(await links.evaluateAll((els) => els.map((el) => el.getAttribute('href')))).toEqual(
      noDates,
    );
    expect(await page.locator('#day-dialog-meta time').getAttribute('datetime')).toBeNull();
    expect(await page.locator('[data-day-next]').isDisabled()).toBe(true);
    expect(await page.locator('[data-day-prev]').isDisabled()).toBe(true);
    await links.first().click();
    await checkLightbox(noDates[0]);
    const url = page.url();
    expect(new URL(url).searchParams.get('date')).toBe('undated');
    await page.goto('/us/');
    await page.goto(url);
    await checkLightbox(noDates[0]);
    await page.goBack();
    await page.locator('.pswp').waitFor({ state: 'detached' });
    await page.locator('[data-open-calendar]').click();
    await button.waitFor();
    expect(await button.evaluate((el) => el === document.activeElement)).toBe(true);
  },
);

test.skipIf(calendarDates.length < 2)(
  '日历轻扫切月与切日，纵向、多指、工具栏和日期边界不切换',
  async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/us/#calendar');
    const picker = page.locator('[data-month-picker]');
    await picker.waitFor();
    const slide = async (selector: string, x: number, y = 4, multi = false) => {
      await page.locator(selector).evaluate(
        (el, { x, y, multi }) => {
          const from = { clientX: 180, clientY: 200 };
          const to = { clientX: 180 + x, clientY: 200 + y };
          for (const name of ['touchstart', 'touchmove', 'touchend']) {
            const ev = new Event(name, { bubbles: true, cancelable: true });
            Object.assign(ev, {
              touches:
                name === 'touchend'
                  ? []
                  : name === 'touchstart'
                    ? [from]
                    : multi
                      ? [to, from]
                      : [to],
              changedTouches: [to],
            });
            el.dispatchEvent(ev);
          }
        },
        { x, y, multi },
      );
    };
    const latest = lastDate.slice(0, 7);
    await slide('#calendar-days', -100);
    expect(await picker.inputValue()).toBe('');
    await slide('#calendar-days', 100);
    expect(await picker.inputValue()).toBe(latest);
    await page.locator('[data-latest-day]').click();
    await page.locator('#day-dialog[open][aria-busy=false]').waitFor();
    for (const action of [
      () => slide('#day-photos', -100),
      () => slide('#day-photos', 80, 120),
      () => slide('#day-photos', 100, 0, true),
      () => slide('.day-toolbar', 100),
      () => slide('#day-photos', 20),
    ]) {
      await action();
      expect(new URL(page.url()).searchParams.get('date')).toBe(lastDate);
    }
    await slide('#day-photos', 100);
    expect(new URL(page.url()).searchParams.get('date')).toBe(calendarDates.at(-2) ?? null);
    await slide('#day-photos', -100);
    expect(new URL(page.url()).searchParams.get('date')).toBe(lastDate);
  },
);

const calendarIndex = /\/calendar\/index-[a-f0-9]+\.json$/;
const calendarGroup = /\/calendar\/(?:undated|\d{4}-\d{2}-\d{2})-[a-f0-9]+\.json$/;
test.skipIf(!dated.length)('日历目录仅按需请求，索引与当日加载失败均能重试', async () => {
  const requests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/calendar/')) requests.push(req.url());
  });
  await page.route(calendarIndex, (route) => route.abort(), { times: 1 });
  await page.route(calendarGroup, (route) => route.abort(), { times: 1 });
  await home();
  expect(requests).toHaveLength(0);
  await page.locator('[data-calendar-open]').click();
  await page.locator('#calendar-dialog [data-retry]').click();
  await page.locator('.calendar-day--has').first().waitFor();
  expect(requests.filter((req) => calendarIndex.test(req))).toHaveLength(2);
  expect(requests.filter((req) => calendarGroup.test(req))).toHaveLength(0);
  await page.locator('[data-latest-day]').click();
  const retry = page.locator('#day-dialog [data-retry]');
  await retry.waitFor();
  expect(await page.locator('#day-photos a').count()).toBe(0);
  await retry.click();
  await page.locator('#day-photos a').first().waitFor();
  expect(requests.filter((req) => calendarGroup.test(req))).toHaveLength(2);
  await page.locator('[data-open-calendar]').click();
  await page.locator('#calendar-dialog[open]').waitFor();
  expect(await page.locator('#day-photos > *').count()).toBe(0);
  expect(requests).toHaveLength(4);
});

test.skipIf(!dated.length)('日历索引或照片字段损坏时显示重试，恢复后才挂载照片', async () => {
  await page.route(calendarIndex, (route) => route.fulfill({ json: [{ date: null }] }), {
    times: 1,
  });
  // 保留照片数量，单独检查字段校验。
  const count = dated.filter((photo) => photo.date === calendarDates.at(-1)).length;
  await page.route(
    calendarGroup,
    (route) => route.fulfill({ json: Array(count).fill({ width: 'bad' }) }),
    { times: 1 },
  );
  await home();
  await page.locator('[data-calendar-open]').click();
  await page.locator('#calendar-dialog [data-retry]').click();
  await page.locator('[data-latest-day]').click();
  const retry = page.locator('#day-dialog [data-retry]');
  await retry.waitFor();
  expect(await page.locator('#day-photos a').count()).toBe(0);
  await retry.click();
  await page.locator('#day-photos a').first().waitFor();
  expect(await page.locator('#day-photos a').count()).toBe(count);
  expect(await retry.isVisible()).toBe(false);
});

test.skipIf(calendarDates.length < 2)('日历切日取消慢请求，过期响应不能覆盖当前照片', async () => {
  const gate = Promise.withResolvers<void>();
  await page.route(
    calendarGroup,
    async (route) => {
      await gate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await home();
  await page.locator('[data-calendar-open]').click();
  const pending = page.waitForRequest(calendarGroup);
  await page.locator('[data-latest-day]').click();
  const original = await pending;
  const failed = page.waitForEvent('requestfailed', (request) => request === original);
  await page.locator('[data-day-prev]').click();
  await page.locator('#day-photos a').first().waitFor();
  gate.resolve();
  await failed;
  const expected = dated.filter((row) => row.date === calendarDates.at(-2)).map((row) => row.src);
  expect(
    await page
      .locator('#day-photos a')
      .evaluateAll((els) => els.map((el) => el.getAttribute('href'))),
  ).toEqual(expected);
  expect(await page.locator('#day-dialog [data-retry]').isVisible()).toBe(false);
});

test.skipIf(dated.filter((row) => row.date === busiest).length < 40)(
  '日历长列表按帧补图，首帧保留全部入口，关闭后停止追加',
  async () => {
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const grid = document.getElementById('day-photos');
        if (!grid) return;
        new MutationObserver(() => {
          if (grid.dataset.first || grid.childElementCount === 0) return;
          grid.dataset.first = JSON.stringify([
            grid.querySelectorAll('a').length,
            grid.querySelectorAll('img').length,
          ]);
        }).observe(grid, { childList: true });
      });
    });
    await openCalendarDay(busiest);
    const grid = page.locator('#day-photos');
    const total = dated.filter((row) => row.date === busiest).length;
    const [links, images] = JSON.parse((await grid.getAttribute('data-first')) ?? '[]');
    expect(links).toBe(total);
    expect(images).toBeGreaterThan(0);
    expect(images).toBeLessThan(total);
    await page.waitForFunction(
      (n) => document.querySelectorAll('#day-photos img').length === n,
      total,
    );
    expect(await grid.locator('img').last().getAttribute('src')).toBeNull();
    await page.locator('[data-open-calendar]').click();
    await page.locator('#calendar-dialog[open]').waitFor();
    await page.locator(`[data-date="${busiest}"]`).click();
    await grid.locator('a').first().waitFor();
    await page.locator('#day-dialog [data-close-dialog]').click();
    await page.locator('#day-dialog').waitFor({ state: 'hidden' });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    expect(await grid.locator('*').count()).toBe(0);
  },
);

test.skipIf(dated.filter((row) => row.date === busiest).length < 30)(
  '日历转屏仍定位同一张，滚到底部进度指向最后一张',
  async () => {
    await openCalendarDay(busiest);
    const count = dated.filter((row) => row.date === busiest).length;
    const index = Math.floor(count * 0.65);
    const chosen = page.locator('#day-photos a').nth(index);
    const progress = async (n: number) =>
      page.waitForFunction(
        (s) => document.querySelector('[data-day-progress]')?.textContent === s,
        `${n} / ${count}`,
      );
    await chosen.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await progress(index + 1);
    for (const [width, height] of [
      [915, 412],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => {
        const el = document.querySelector<HTMLElement>('#day-photos');
        return el && getComputedStyle(el).columnCount === (innerWidth > 900 ? '2' : '1');
      });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await progress(index + 1);
      expect(
        await chosen.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.top < (el.closest('dialog')?.getBoundingClientRect().bottom ?? 0) &&
            r.bottom > (document.querySelector('.day-toolbar')?.getBoundingClientRect().bottom ?? 0)
          );
        }),
      ).toBe(true);
    }
    await page.locator('#day-dialog').evaluate((d) => (d.scrollTop = d.scrollHeight));
    await progress(count);
  },
);

test.skipIf(!dated.length)('日历灯箱开场时快速后退再前进，旧关闭动效不会撤销前进', async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openCalendarDay(busiest);
  const first = page.locator('#day-photos a').first();
  const src = await first.getAttribute('href');
  await first.click();
  await page.waitForFunction(() => window.pswp?.opener.isOpening);
  const original = await page.locator('.pswp').elementHandle();
  await page.goBack();
  await page.goForward();
  await page.waitForFunction((node) => !node?.isConnected, original);
  await waitForViewer();
  await checkLightbox(src);
  expect(new URL(page.url()).searchParams.get('photo')).toBe(
    await first.getAttribute('data-photo-id'),
  );
  await page.keyboard.press('Escape');
  await page.locator('.pswp').waitFor({ state: 'detached' });
  expect(await page.locator('#day-dialog').isVisible()).toBe(true);
});

test('影像为空时同时隐藏入口和列表', () =>
  withVideoSite(page, 'empty', async () => {
    await home();
    expect(await page.locator('#videos,.site-nav a[href="/us/#videos"]').count()).toBe(0);
  }));

test('影像按封面方向分组，断点两侧可完整浏览，播放提示和播放器可见', () =>
  withVideoSite(page, 'mixed', async () => {
    await home();
    const nav = page.getByRole('link', { name: '影像', exact: true });
    expect(await nav.count()).toBe(1);
    await nav.click();
    const section = page.locator('#videos');
    expect(await section.locator('.video-card').count()).toBe(8);
    expect(await section.getByText('旅行短片', { exact: true }).count()).toBe(1);
    expect(await section.getByText('竖屏随拍', { exact: true }).count()).toBe(1);
    expect(await section.innerText()).not.toContain('BV1');
    const first = section.locator('.video-card').first();
    expect(await first.innerText()).toContain('1:02:05');
    expect(await first.innerText()).toContain('东山岛');
    expect(
      await section.locator('.video-grid').last().locator('.video-card').first().innerText(),
    ).toContain('0:42');
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [600, 800],
      [601, 860],
      [900, 900],
      [901, 800],
      [915, 412],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await section.evaluate((el) => el.scrollIntoView());
      const layout = await page.evaluate(() => {
        const header = document.querySelector('.site-header')?.getBoundingClientRect();
        const top = document.querySelector('#videos-title')?.getBoundingClientRect().top ?? 0;
        const grids = Array.from(document.querySelectorAll<HTMLElement>('.video-grid'), (row) => {
          row.scrollLeft = 0;
          const cards = Array.from(row.querySelectorAll<HTMLElement>('.video-card-cover'));
          const rect = cards[0].getBoundingClientRect();
          return {
            first: rect.width,
            ratio: rect.width / rect.height,
            visible: cards.filter((c) => {
              const r = c.getBoundingClientRect();
              return (
                r.left >= row.getBoundingClientRect().left - 1 &&
                r.right <= row.getBoundingClientRect().right + 1 &&
                Math.abs(r.top - rect.top) < 1
              );
            }).length,
            scrollable: row.scrollWidth > row.clientWidth,
          };
        });
        return {
          grids,
          overflow: document.documentElement.scrollWidth > innerWidth,
          clear: top >= (header?.bottom ?? 0),
        };
      });
      expect(layout.overflow, String(width)).toBe(false);
      expect(layout.clear, String(width)).toBe(true);
      const [wide, portrait] = layout.grids;
      expect(wide.visible, String(width)).toBe(width <= 600 ? 1 : width <= 900 ? 2 : 3);
      expect(portrait.visible, String(width)).toBe(width <= 600 ? 2 : width <= 900 ? 4 : 5);
      expect(wide.scrollable).toBe(width <= 600);
      expect(portrait.scrollable).toBe(width <= 600);
      expect(wide.ratio).toBeCloseTo(16 / 9, 2);
      expect(portrait.ratio).toBeCloseTo(9 / 16, 2);
      if (width === 390) {
        expect(wide.first).toBeGreaterThan(310);
        expect(portrait.first).toBeGreaterThanOrEqual(158);
      }
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.locator('.player-toggle').click({ trial: true });
      await section.locator('.video-card').last().click({ trial: true });
    }
  }));

for (const sample of ['one', 'portrait', 'pair'] as const) {
  test(`影像精选与横竖并排 · ${sample}`, () =>
    withVideoSite(page, sample, async () => {
      await home();
      await page.getByRole('link', { name: '影像', exact: true }).click();
      expect(await page.locator('#videos h3').count()).toBe(0);
      if (sample !== 'portrait')
        expect(await page.locator('.video-description').innerText()).toContain('日落');
      for (const width of [320, 390, 601, 915, 1440]) {
        await page.setViewportSize({ width, height: 760 });
        const boxes = await page.locator('.video-card-cover').evaluateAll((cards) =>
          cards.map((card) => {
            const { x, y, width, height } = card.getBoundingClientRect();
            return { x, y, width, height };
          }),
        );
        expect(boxes).toHaveLength(sample === 'pair' ? 2 : 1);
        for (const box of boxes) {
          expect(box.x).toBeGreaterThan(0);
          expect(box.x + box.width).toBeLessThan(width);
        }
        if (sample === 'pair') {
          if (width > 600) {
            expect(Math.abs(boxes[0].height - boxes[1].height)).toBeLessThan(1);
            expect(boxes[0].y).toBe(boxes[1].y);
          } else expect(boxes[1].y).toBeGreaterThan(boxes[0].y + boxes[0].height);
        }
      }
    }));
}

async function mockVideoPages() {
  const targets: string[] = [];
  await page.context().route(/^https:\/\/(?:www\.)?(?:bilibili|douyin)\.com\//, (route) => {
    targets.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<title>视频</title>' });
  });
  return targets;
}

async function dragVideoRow(release: 'inside' | 'outside') {
  const row = page.locator('.video-grid').first();
  await row.evaluate((el) => (el.scrollLeft = 0));
  const rect = await row.locator('.video-card').first().boundingBox();
  if (!rect) throw Error('缺少影像卡片');
  await page.mouse.move(rect.x + rect.width - 30, rect.y + 60);
  await page.mouse.down();
  await page.mouse.move(release === 'inside' ? rect.x + 22 : 2, rect.y + 60, { steps: 12 });
  await page.mouse.up();
  expect(await row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
}

test('影像拖动不误开，回车打开分 P，再点击抖音，保留位置与音乐', () =>
  withVideoSite(page, 'mixed', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const targets = await mockVideoPages();
    await home();
    await play();
    await page.getByRole('link', { name: '影像', exact: true }).click();
    const card = page.getByRole('link', { name: /海岸公路.*B 站.*新窗口/ });
    await dragVideoRow('inside');
    expect(targets).toEqual([]);
    await card.focus();
    expect(await card.evaluate((el) => el.matches(':focus'))).toBe(true);
    const clip = page.getByRole('link', { name: /晨雾里的灯塔.*抖音.*新窗口/ });
    for (const link of [card, clip]) {
      await link.scrollIntoViewIfNeeded();
      const top = await page.evaluate(() => scrollY);
      const popup = page.waitForEvent('popup', { timeout: 5000 });
      if (link === card) await page.keyboard.press('Enter');
      else await link.click();
      const opened = await popup;
      await opened.waitForLoadState();
      expect(await opened.evaluate(() => window.opener)).toBeNull();
      await opened.close();
      expect(Math.abs((await page.evaluate(() => scrollY)) - top)).toBeLessThan(2);
      expect(await page.evaluate(() => document.querySelector('audio')?.paused)).toBe(false);
    }
    expect(targets).toEqual([
      'https://www.bilibili.com/video/BV1abcdefghj/?p=2',
      'https://www.douyin.com/video/7390123456789012345',
    ]);
  }));

test('影像拖到横滑区外松手后，首次回车和切到宽屏后的首次点击都能打开作品', () =>
  withVideoSite(page, 'mixed', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const targets = await mockVideoPages();
    await home();
    await page.getByRole('link', { name: '影像', exact: true }).click();
    const row = page.locator('.video-grid').first();
    const card = row.locator('.video-watch').first();
    const href = await card.evaluate((link: HTMLAnchorElement) => link.href);
    for (const action of ['enter', 'resize']) {
      await dragVideoRow('outside');
      if (action === 'resize') {
        await page.setViewportSize({ width: 1024, height: 768 });
        expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
      const popup = page.waitForEvent('popup', { timeout: 5000 });
      if (action === 'enter') await card.press('Enter');
      else await card.click();
      const opened = await popup;
      await opened.waitForLoadState();
      expect(opened.url()).toBe(href);
      await opened.close();
    }
    expect(targets).toHaveLength(2);
  }));

test('影像锚点定位后横滑到另一条作品，浏览器后退恢复离开时的位置和焦点', () =>
  withVideoSite(page, 'linked', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/us/albums/${encodeURIComponent(albums[0].slug)}/`);
    const selected = '#video-bilibili-BV1abcdefghj-p2';
    const first = page.locator(`${selected} .video-album`);
    const arrivedHome = async () => {
      await page.locator('.hero.is-enhanced').waitFor();
      await waitForTransition();
      expect(new URL(page.url()).hash).toBe(selected);
    };
    const arrivedAtAlbum = async () => {
      await page.locator('.videos--related').waitFor();
      await waitForTransition();
    };
    await first.click();
    await arrivedHome();
    const row = page.locator('.video-grid').first();
    expect(await row.evaluate((el) => el.scrollLeft)).toBe(0);
    const link = page.locator('#video-bilibili-BV1abcdefghj .video-album');
    await link.scrollIntoViewIfNeeded();
    const position = () => row.evaluate((el) => ({ left: el.scrollLeft, top: window.scrollY }));
    const before = await position();
    expect(before.left).toBeGreaterThan(100);
    await link.click();
    await arrivedAtAlbum();
    // 同一个锚点第二次进入首页，保留第一张的位置，不能覆盖上一次横滑记录。
    await first.click();
    await arrivedHome();
    expect((await position()).left).toBe(0);
    await first.click();
    await arrivedAtAlbum();
    await page.goBack();
    await arrivedHome();
    expect((await position()).left).toBe(0);
    expect(await first.evaluate((el) => el.matches(':focus'))).toBe(true);
    await page.goBack();
    await arrivedAtAlbum();
    await page.goBack();
    await arrivedHome();
    expect(await position()).toEqual(before);
    expect(await link.evaluate((el) => el.matches(':focus'))).toBe(true);
    await page.goForward();
    await arrivedAtAlbum();
    await page.goForward();
    await arrivedHome();
    expect((await position()).left).toBe(0);
    expect(await first.evaluate((el) => el.matches(':focus'))).toBe(true);
  }));

test('影像与相册双向跳转定位到具体分 P，返回恢复横滑位置，播放链接独立', () =>
  withVideoSite(page, 'linked', async () => {
    const targets = await mockVideoPages();
    await page.setViewportSize({ width: 390, height: 844 });
    await home();
    await play();
    const audio = await page.locator('audio').elementHandle();
    await page.getByRole('link', { name: '影像', exact: true }).click();
    const row = page.locator('.video-grid').first();
    const card = page.locator('#video-bilibili-BV1abcdefghj');
    const link = card.locator('.video-album');
    const path = `/us/albums/${encodeURIComponent(albums[0].slug)}/`;
    expect(await page.locator('.video-album').count()).toBe(3);
    expect(await link.getAttribute('href')).toBe(path);
    await link.scrollIntoViewIfNeeded();
    const left = await row.evaluate((el) => el.scrollLeft);
    expect(left).toBeGreaterThan(100);
    await link.click();
    const related = page.locator('.videos--related');
    await related.waitFor();
    expect(new URL(page.url()).pathname).toBe(path);
    expect(await related.locator('h2').innerText()).toBe('相关影像');
    expect(
      await related.locator('.video-card').evaluateAll((items) => items.map((el) => el.id)),
    ).toEqual([
      'video-bilibili-BV1abcdefghj-p2',
      'video-bilibili-BV1abcdefghj',
      'video-douyin-7390123456789012345',
    ]);
    expect(await page.locator('#album-gallery a[data-pswp]').count()).toBe(albums[0].photos.length);
    await page.locator('.detail__nav a').first().click();
    await page.locator('.hero.is-enhanced').waitFor();
    await waitForTransition();
    expect(await row.evaluate((el) => el.scrollLeft)).toBeCloseTo(left, 0);
    await link.press('Enter');
    await related.waitFor();
    const back = related.getByRole('link', { name: '在首页查看《海岸公路》' });
    await back.click();
    const selected = page.locator('#video-bilibili-BV1abcdefghj-p2');
    await page.locator('.hero.is-enhanced').waitFor();
    await waitForTransition();
    expect(new URL(page.url()).hash).toBe('#video-bilibili-BV1abcdefghj-p2');
    expect(
      await selected.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top >= 60 && r.top < innerHeight;
      }),
    ).toBe(true);
    expect(
      await page.evaluate(
        (original) =>
          original === document.querySelector('audio') && !document.querySelector('audio')?.paused,
        audio,
      ),
    ).toBe(true);
    expect(targets).toEqual([]);
    const popup = page.waitForEvent('popup', { timeout: 5000 });
    await selected.locator('.video-watch').click();
    const opened = await popup;
    await opened.waitForLoadState();
    await opened.close();
    expect(targets).toEqual(['https://www.bilibili.com/video/BV1abcdefghj/?p=2']);
    if (albums[1]) {
      await page.goto(`/us/albums/${encodeURIComponent(albums[1].slug)}/`);
      expect(await page.locator('#videos').count()).toBe(0);
    }
  }));

test('影像分享复制稳定锚点，剪贴板不可用时仍可手动复制', () =>
  withVideoSite(page, 'linked', async () => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            if (document.body.dataset.copied) throw Error('clipboard unavailable');
            document.body.dataset.copied = text;
          },
        },
      });
    });
    await home();
    await page.getByRole('link', { name: '影像', exact: true }).click();
    const button = page.locator('[data-video-share]').first();
    const expected = new URL('/us/#video-bilibili-BV1abcdefghj-p2', page.url()).href;
    await button.click();
    expect(await page.locator('body').getAttribute('data-copied')).toBe(expected);
    await button.click();
    const input = page.locator('[data-video-share-input]').first();
    await input.waitFor({ state: 'visible' });
    expect(await input.inputValue()).toBe(expected);
  }));

test('影像清晰封面失败后可手动重试，成功后隐藏重试按钮', () =>
  withVideoSite(page, 'mixed', async () => {
    let failed = false;
    await page.route(/\/media\/covers\/.*-\d+\.webp(?:\?.*)?$/, async (route) => {
      const url = route.request().url();
      if (!url.includes('cover-retry') && !failed) {
        failed = true;
        return route.abort();
      }
      return route.fallback();
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await home();
    await page.getByRole('link', { name: '影像', exact: true }).click();
    const retry = page.locator('[data-video-cover-retry]').first();
    await retry.waitFor({ state: 'visible' });
    const image = retry.locator('xpath=ancestor::article').locator('img[data-video-cover]');
    await retry.click();
    await page.waitForFunction(
      (element) =>
        element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0,
      await image.elementHandle(),
    );
    expect(await retry.isHidden()).toBe(true);
    expect(await image.getAttribute('src')).toContain('cover-retry=1');
  }));

for (const [width, height] of [
  [390, 800],
  [1440, 680],
]) {
  test(`影像性能 · ${width}px：十二张不同封面首屏零请求，滚动到末尾后再解码远处的封面`, () =>
    withVideoSite(page, 'many', async () => {
      const requests = new Set<string>();
      const external: string[] = [];
      await page.context().route(
        (url) => url.origin !== server.url.origin,
        (route) => {
          external.push(new URL(route.request().url()).hostname);
          return route.abort();
        },
      );
      page.on('request', (req) => {
        const path = new URL(req.url()).pathname;
        if (path.startsWith('/us/media/covers/')) requests.add(path);
      });
      await page.setViewportSize({ width, height });
      await home();
      const images = page.locator('#videos img[data-preview]');
      expect(await images.count()).toBe(12);
      expect(await page.locator('#videos img[src]').count(), String(width)).toBe(0);
      expect(requests.size, String(width)).toBe(0);
      await page.locator('#videos').evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
      const decoded = async (index: number) => {
        await page.waitForFunction((i) => {
          const img = document.querySelectorAll<HTMLImageElement>('#videos img[data-preview]')[i];
          return img.complete && img.naturalWidth > 0 && !img.classList.contains('is-loading');
        }, index);
      };
      await decoded(0);
      const last = images.last();
      expect(await last.getAttribute('src')).toBeNull();
      const loaded = await page.locator('#videos img[src]').count();
      expect(loaded).toBeLessThan(12);
      expect(requests.size).toBeGreaterThan(0);
      expect(requests.size).toBeLessThanOrEqual(loaded * 2);
      await last.evaluate((el) =>
        el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'end' }),
      );
      await decoded(11);
      expect(
        requests.has(
          await last.evaluate((img: HTMLImageElement) => new URL(img.currentSrc).pathname),
        ),
      ).toBe(true);
      expect(external).toEqual([]);
    }));
}

test('影像慢网先显示预览，清晰图解码后淡入，失败仍保留完整封面占位', () =>
  withVideoSite(page, 'mixed', async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 390, height: 844 });
    const gate = Promise.withResolvers<void>();
    const requested: string[] = [];
    await page.route(/\/media\/covers\/.*-\d+\.webp$/, async (route) => {
      requested.push(route.request().url());
      await gate.promise;
      if (/-(320|640)\.webp$/.test(route.request().url())) return route.abort();
      await route.fallback();
    });
    try {
      await home();
      expect(requested).toHaveLength(0);
      await page.locator('#videos').evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
      const selector = '.video-grid .video-card:first-child:not(.is-vertical) img[data-preview]';
      await page.locator(`${selector}[src]`).waitFor({ state: 'attached' });
      expect(
        await page
          .locator(selector)
          .evaluate((el) => getComputedStyle(el.parentElement ?? el).backgroundImage),
      ).toContain('-lqip.webp');
      await checkFade([selector], gate.resolve);
      const portrait = '.is-vertical img[data-preview]';
      await page.locator(portrait).first().scrollIntoViewIfNeeded();
      await page.waitForFunction((s) => {
        const img = document.querySelector<HTMLImageElement>(s);
        return img?.hasAttribute('src') && img.complete && !img.naturalWidth;
      }, portrait);
      expect(
        await page
          .locator(portrait)
          .first()
          .evaluate((el) => getComputedStyle(el).opacity),
      ).toBe('0');
      expect(
        await page
          .locator(portrait)
          .first()
          .evaluate((el) => getComputedStyle(el.parentElement ?? el).backgroundImage),
      ).toContain('-lqip.webp');
    } finally {
      gate.resolve();
    }
  }));
