import { expect, test } from 'bun:test';
import { join } from 'node:path';
import sharp from 'sharp';
import audio from '../src/data/audio-manifest.json';
import site from '../src/data/site.json';
import { albums } from '../src/lib/albums';
import { coverMedia, heroMedia, photoMedia } from '../src/lib/media';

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

test('首页轮播包含横向大图、小图和占位图，视频封面尺寸与清单一致', async () => {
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
  for (const { bvid } of site.videos as { bvid: string }[]) {
    const cover = coverMedia(bvid);
    if (cover) await checkWebp(cover.src, cover.width, cover.height);
  }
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
      for (const photo of album.photos) {
        const large = photoMedia(album.slug, photo.file)?.large;
        expect(detail.includes(`href="/us/${large}"`)).toBe(true);
      }
    }
  });
}
