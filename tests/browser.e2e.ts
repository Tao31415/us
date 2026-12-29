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
