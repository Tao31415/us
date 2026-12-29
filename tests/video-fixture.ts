import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import sharp from 'sharp';
import site from '../src/data/site.json';
import { albums } from '../src/lib/albums';
import { runScript } from './workspace';

const root = join(import.meta.dir, '..');
const wide = {
  title: '海岸公路',
  url: 'https://www.bilibili.com/video/BV1abcdefghj/?p=2&from=share',
  place: '东山岛',
  date: '2026-05',
  durationSec: 3725,
  description: '一路向海，赶在日落前抵达。',
  cover: 'wide.jpg',
};
const tall = {
  title: '晨雾里的灯塔',
  url: 'https://www.douyin.com/video/7390123456789012345',
  durationSec: 42,
  cover: 'tall.jpg',
};
const mixed = [
  wide,
  tall,
  {
    ...wide,
    title: '沿着海岸线一直走到日落的地方'.repeat(6),
    url: 'https://www.douyin.com/video/7390123456789012346',
  },
  { ...wide, title: '午后', url: 'https://www.bilibili.com/video/BV1abcdefghj/' },
  ...[3, 4, 5, 6].map((p) => ({
    ...tall,
    title: `在路上 · ${p}`,
    url: `https://www.bilibili.com/video/BV1abcdefghj/?p=${p}`,
  })),
];
const linked = mixed.map((item, i) =>
  [0, 1, 3].includes(i) ? { ...item, albumSlug: albums[0].slug } : item,
);
const many = Array.from({ length: 12 }, (_, i) => ({
  ...wide,
  title: `沿海公路 · ${i + 1}`,
  url: `https://www.bilibili.com/video/BV1abcdefghj/?p=${i + 1}`,
  cover: `scene-${i}.jpg`,
}));
const samples = {
  empty: [],
  one: [wide],
  portrait: [tall],
  pair: [wide, tall],
  mixed,
  linked,
  many,
};

// Build the real homepage against isolated synthetic video data. Fall back to dist for photos,
// music and fonts so this never needs the user's source directories or a second media copy.
export async function withVideoSite(
  page: Page,
  sample: keyof typeof samples,
  run: () => Promise<void>,
) {
  const cache = join(root, '.astro');
  await mkdir(cache, { recursive: true });
  const dir = await mkdtemp(join(cache, 'video-test-'));
  try {
    for (const name of ['src', 'astro.config.mjs', 'tsconfig.json']) {
      await cp(join(root, name), join(dir, name), {
        recursive: true,
        filter: (file) => file !== join(root, 'src/media'),
      });
    }
    await Bun.write(
      join(dir, 'src/data/site.json'),
      JSON.stringify({ ...site, videos: samples[sample] }),
    );
    const covers = new Set(samples[sample].map((item) => item.cover));
    for (const [i, name] of [...covers].entries()) {
      const [width, height] = name === 'tall.jpg' ? [900, 1600] : [1600, 900];
      const image = await sharp({
        create: { width, height, channels: 3, background: { r: 50 + i * 15, g: 124, b: 152 } },
      })
        .jpeg()
        .toBuffer();
      await Bun.write(join(dir, 'src/media/covers', name), image);
    }
    for (const script of ['prepare-videos.ts', 'check-videos.ts']) {
      const result = runScript(dir, script);
      if (result.code !== 0) throw Error(result.output);
    }
    const build = Bun.spawnSync(
      [process.execPath, '--bun', join(root, 'node_modules/astro/bin/astro.mjs'), 'build'],
      {
        cwd: dir,
        env: { ...process.env, MEDIA_DIR: '', AUDIO_DIR: '' },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );
    if (build.exitCode !== 0) throw Error(build.stderr.toString());
    await page.route('/us/**', async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(4));
      if (path.split('/').includes('..')) return route.abort();
      const file = join(dir, 'dist', path, !path || path.endsWith('/') ? 'index.html' : '');
      if (await Bun.file(file).exists()) return route.fulfill({ path: file });
      return route.continue();
    });
    await run();
  } finally {
    // Stop responsive image selection before detaching the fixture routes.
    await page.close();
    await rm(dir, { recursive: true });
  }
}
