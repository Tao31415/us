import { expect, test } from 'bun:test';
import { join } from 'node:path';
import sharp from 'sharp';
import audio from '../src/data/audio-manifest.json';
import site from '../src/data/site.json';
import videoManifest from '../src/data/video-manifest.json';
import { albums } from '../src/lib/albums';
import { heroMedia, photoMedia, photoSrcset } from '../src/lib/media';
import { resolveVideos, withCovers } from '../src/lib/videos';

const root = join(import.meta.dir, '..', process.env.TEST_DIST === '1' ? 'dist' : 'public');

test('大标题字体文件存在，生成时收集的字符覆盖首页和相册标题', async () => {
  const css = await Bun.file(join(import.meta.dir, '../src/styles/hero-font.css')).text();
  const covered = css.match(/覆盖: (.*?) \*\//)?.[1] ?? '';
  const titles = [
    site.hero.title,
    ...(site.hero.titleLines ?? []),
    ...albums.map((album) => album.title),
  ];
  const missing = [...new Set(titles.join('').replace(/\s/g, ''))].filter(
    (c) => !covered.includes(c),
  );
  expect(missing.length, '标题变动后请执行 bun run build:font').toBe(0);
  const path = 'fonts/lxgwwenkai-bold-title.woff2';
  expect(css).toContain(`/us/${path}`);
  expect(await Bun.file(join(root, path)).slice(0, 4).text()).toBe('wOF2');
});

async function checkWebp(src: string, width?: number, height?: number) {
  expect(src).toMatch(/^media\/.+\.webp$/);
  expect(src.split('/')).not.toContain('..');
  const path = join(root, src);
  expect(Bun.file(path).size, `缺少 WebP 产物 ${src}`).toBeGreaterThan(0);
  const info = await sharp(path).metadata();
  expect(info.format).toBe('webp');
  if (width !== undefined) expect(info.width).toBe(width);
  if (height !== undefined) expect(info.height).toBe(height);
}

test('首页轮播包含横向大图、小图和占位图', async () => {
  expect(site.hero.slides.length).toBeGreaterThan(0);
  for (const { image } of site.hero.slides) {
    const hero = heroMedia(image);
    if (!hero) throw new Error('轮播图片未登记在清单中');
    expect(hero.width).toBeGreaterThan(hero.height);
    expect(hero.smallWidth).toBeGreaterThan(hero.smallHeight);
    await checkWebp(hero.src, hero.width, hero.height);
    await checkWebp(hero.srcSmall, hero.smallWidth, hero.smallHeight);
    await checkWebp(hero.placeholder);
  }
});

test('每条视频均有封面，预览与各档尺寸对应，构建页面引用本地图片和规范播放页', async () => {
  const videos = withCovers(
    resolveVideos(site.videos, videoManifest.redirects, albums),
    videoManifest,
  );
  expect(videos).toHaveLength(site.videos.length);
  expect(Object.keys(videoManifest.covers)).toHaveLength(videos.length);
  for (const { cover } of videos) {
    for (const item of [...cover.variants, cover.placeholder])
      await checkWebp(item.src, item.width, item.height);
  }
  if (process.env.TEST_DIST !== '1') return;
  const home = await Bun.file(join(root, 'index.html')).text();
  const links: string[] = [];
  const images = new Map<string, Record<string, string>>();
  let navigation = 0;
  let href = '';
  new HTMLRewriter()
    .on('.site-nav a[href="/us/#videos"]', {
      element() {
        navigation++;
      },
    })
    .on('#videos a.video-watch', {
      element(el) {
        href = el.getAttribute('href') ?? '';
        links.push(href);
        expect(el.getAttribute('target')).toBe('_blank');
        expect(el.getAttribute('rel')?.split(/\s+/).sort()).toEqual(['noopener', 'noreferrer']);
      },
    })
    .on('#videos .video-card img[data-preview]', {
      element(el) {
        images.set(href, Object.fromEntries(el.attributes));
      },
    })
    .transform(home);
  expect(links.sort()).toEqual(videos.map((v) => v.url).sort());
  expect(navigation).toBe(videos.length ? 1 : 0);
  const relatedLinks = (html: string) => {
    const result: string[] = [];
    let key = '';
    new HTMLRewriter()
      .on('#videos .video-card', {
        element(el) {
          key = el.getAttribute('id') ?? '';
        },
      })
      .on('#videos .video-album', {
        element(el) {
          expect(el.getAttribute('target')).toBeNull();
          result.push(`${key}:${el.getAttribute('href')}`);
        },
      })
      .transform(html);
    return result.sort();
  };
  expect(relatedLinks(home)).toEqual(
    videos
      .flatMap((v) =>
        v.album ? [`video-${v.key}:/us/albums/${encodeURIComponent(v.album.slug)}/`] : [],
      )
      .sort(),
  );
  for (const album of albums) {
    const detail = await Bun.file(join(root, 'albums', album.slug, 'index.html')).text();
    const related = videos.filter((v) => v.album?.slug === album.slug);
    expect(detail.includes('id="videos"')).toBe(related.length > 0);
    expect(relatedLinks(detail)).toEqual(
      related.map((v) => `video-${v.key}:/us/#video-${v.key}`).sort(),
    );
  }
  for (const { url, cover } of videos) {
    expect(images.get(url)).toMatchObject({
      'data-src': `/us/${cover.variants[0].src}`,
      'data-srcset': cover.variants.map((item) => `/us/${item.src} ${item.width}w`).join(', '),
      'data-preview': `/us/${cover.placeholder.src}`,
      width: String(cover.width),
      height: String(cover.height),
      loading: 'lazy',
    });
    expect(images.get(url)?.sizes).toBeTruthy();
  }
});

test('照片 srcset 按宽度包含中间档，旧清单和小图尺寸可安全回退', () => {
  expect(
    photoSrcset('/us/', {
      thumb: 'media/thumb.webp',
      thumbWidth: 600,
      medium: 'media/medium.webp',
      mediumWidth: 960,
      large: 'media/large.webp',
      width: 1800,
    }),
  ).toBe('/us/media/thumb.webp 600w, /us/media/medium.webp 960w, /us/media/large.webp 1800w');
  expect(
    photoSrcset('', {
      thumb: 'thumb.webp',
      thumbWidth: 400,
      medium: 'medium.webp',
      mediumWidth: 400,
      large: 'large.webp',
      width: 400,
    }),
  ).toBe('large.webp 400w');
  expect(
    photoSrcset('/us/', {
      thumb: 'media/thumb.webp',
      thumbWidth: 600,
      large: 'media/large.webp',
      width: 1800,
    }),
  ).toBe('/us/media/thumb.webp 600w, /us/media/large.webp 1800w');
});

test('相册、封面和照片引用有效，每张 WebP 的尺寸与清单一致', async () => {
  expect(new Set(albums.map((a) => a.slug)).size).toBe(albums.length);
  for (const album of albums) {
    const files = new Set(album.photos.map((p) => p.file));
    expect(files.size).toBeGreaterThan(0);
    expect(files.size).toBe(album.photos.length);
    if (album.cover) expect(files.has(album.cover)).toBe(true);
    for (const file of files) {
      const m = photoMedia(album.slug, file);
      if (!m) throw new Error('相册照片未登记在清单中');
      await checkWebp(m.thumb, m.thumbWidth, m.thumbHeight);
      if (m.medium) {
        await checkWebp(m.medium, m.mediumWidth, m.mediumHeight);
        expect(m.mediumWidth).toBeGreaterThanOrEqual(m.thumbWidth);
        expect(m.mediumWidth).toBeLessThanOrEqual(m.width);
      }
      await checkWebp(m.large, m.width, m.height);
      await checkWebp(m.placeholder);
      if (m.date) expect(new Date(m.date).toISOString().slice(0, 10)).toBe(m.date);
    }
  }
}, 20000);

test('歌单中的 m4a 文件、大小及英文文件名与清单对应', async () => {
  expect(audio.bitrate).toBe('64k');
  expect(audio.tracks.length).toBeGreaterThan(0);
  expect(new Set(audio.tracks.map((t) => t.id)).size).toBe(audio.tracks.length);
  for (const track of audio.tracks) {
    expect(track.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    expect(track.src).toBe(`audio/${track.id}.m4a`);
    const file = Bun.file(join(root, track.src));
    expect(file.size).toBe(track.size);
    expect(await file.slice(4, 8).text()).toBe('ftyp');
  }
});

test.skipIf(!Bun.which('ffprobe'))(
  '每首已发布音频的实际编码为 AAC',
  () => {
    for (const track of audio.tracks) {
      const result = Bun.spawnSync([
        'ffprobe',
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=codec_name',
        '-of',
        'csv=p=0',
        join(root, track.src),
      ]);
      expect(result.exitCode, track.id).toBe(0);
      expect(result.stdout.toString().trim(), track.id).toBe('aac');
    }
  },
  30000,
);

if (process.env.TEST_DIST === '1') {
  test('构建的首页和每本相册都在 /us/ 下引用正确的页面与媒体', async () => {
    const home = await Bun.file(join(root, 'index.html')).text();
    for (const album of albums) {
      const path = `albums/${album.slug}/`;
      expect(home.includes(`href="/us/${path}"`)).toBe(true);
      const detail = await Bun.file(join(root, path, 'index.html')).text();
      expect(detail.includes('/us/undefined')).toBe(false);
      expect(detail.includes('id="calendar-data"')).toBe(false);
      expect([...detail.matchAll(/\sdata-pswp(?=[ >])/g)]).toHaveLength(album.photos.length);
      const links = new Map<string, Record<string, string | undefined>>();
      new HTMLRewriter()
        .on('#album-photos a[data-pswp]', {
          element(link) {
            const href = link.getAttribute('href');
            if (href) links.set(href, Object.fromEntries(link.attributes));
          },
        })
        .transform(detail);
      for (const photo of album.photos) {
        const media = photoMedia(album.slug, photo.file);
        const link = links.get(`/us/${media?.large}`);
        if (!media || !link) throw Error('相册入口与媒体清单不匹配');
        expect(link['data-astro-prefetch']).toBe('false');
        expect(link['data-date']).toBe(media.date);
        expect(link['data-pswp-width']).toBe(String(media.width));
        expect(link['data-pswp-height']).toBe(String(media.height));
        expect(Boolean(link['data-alt'])).toBe(Boolean(photo.alt));
        expect(Boolean(link['data-caption'])).toBe(Boolean(photo.caption));
      }
    }
  });
}

if (process.env.TEST_DIST === '1') {
  test('日历静态目录、当日照片和相册跳转逐项对应，首页不含内联照片清单', async () => {
    const home = await Bun.file(join(root, 'index.html')).text();
    expect(home.includes('id="calendar-data"')).toBe(false);
    const index = home.match(/data-calendar-index="([^"]+)"/)?.[1] ?? '';
    expect(index).toMatch(/^\/us\/calendar\/index-[a-f0-9]+\.json$/);
    const rows = await Bun.file(join(root, index.slice(4))).json();
    const expected = new Map<string, string[]>();
    const ids = new Set<string>();
    for (const album of albums)
      for (const photo of album.photos) {
        const media = photoMedia(album.slug, photo.file);
        if (!media) throw Error('Missing media');
        const day = media.date ?? 'undated';
        const arr = expected.get(day) ?? [];
        arr.push(`/us/${media.large}`);
        expected.set(day, arr);
      }
    expect(rows.map((row: { date: string }) => row.date)).toEqual([...expected.keys()].sort());
    for (const row of rows) {
      expect(row.url.startsWith(`/us/calendar/${row.date}-`)).toBe(true);
      const items = await Bun.file(join(root, row.url.slice(4))).json();
      expect(items.length).toBe(row.count);
      expect(items[0].thumb).toBe(row.thumb);
      expect(items.map((item: { large: string }) => item.large)).toEqual(expected.get(row.date));
      for (const item of items) {
        expect(ids.has(item.id)).toBe(false);
        ids.add(item.id);
        const url = new URL(item.href, 'https://example.test');
        const album = albums.find(
          (a) => `/us/albums/${encodeURIComponent(a.slug)}/` === url.pathname,
        );
        const file = url.searchParams.get('photo');
        if (!album || !file) throw Error('无相册链接');
        const media = photoMedia(album.slug, file);
        const photo = album.photos.find((entry) => entry.file === file);
        expect(item.album).toBe(album.title || album.slug);
        expect(item.alt).toBe(photo?.alt ?? '');
        expect(item.caption).toBe(photo?.caption ?? '');
        expect([item.width, item.height]).toEqual([media?.width, media?.height]);
        expect(item.large === `/us/${media?.large}` && item.thumb === `/us/${media?.thumb}`).toBe(
          true,
        );
        expect(item.medium).toBe(media?.medium ? `/us/${media.medium}` : undefined);
        expect(item.mediumWidth).toBe(media?.mediumWidth);
        expect(item.mediumHeight).toBe(media?.mediumHeight);
      }
    }
  });
}
