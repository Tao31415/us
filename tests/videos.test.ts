import { expect, test } from 'bun:test';
import { join } from 'node:path';
import sharp from 'sharp';
import { resolveVideos } from '../src/lib/videos';
import { runScript, withWorkspace } from './workspace';

const bvid = 'BV1abcdefghj';
const video = { bvid, title: '海岸' };
const data = (dir: string, name: string) => join(dir, 'src/data', `${name}.json`);
const source = (dir: string, name = `${bvid}.jpg`) => join(dir, 'src/media/covers', name);
const saveVideos = (dir: string, videos: unknown[]) =>
  Bun.write(data(dir, 'site'), JSON.stringify({ videos }));

async function image(file: string, width = 1600, height = 900, orientation = 1) {
  const bytes = await sharp({ create: { width, height, channels: 3, background: '#88aacc' } })
    .withMetadata({ orientation })
    .jpeg()
    .toBuffer();
  await Bun.write(file, bytes);
}

test('没有照片源时单独生成视频清单，按 EXIF 保留完整竖图，照片配置不变', () =>
  withWorkspace(async (dir) => {
    await saveVideos(dir, [video]);
    await image(source(dir), 1600, 900, 6);
    await Bun.write(data(dir, 'media-manifest'), '{"hero":{},"photos":{},"covers":{}}');
    await Bun.write(data(dir, 'albums'), '{"albums":[]}');
    const snapshot = () =>
      Promise.all(
        ['site', 'albums', 'media-manifest'].map((name) => Bun.file(data(dir, name)).text()),
      );
    const before = await snapshot();
    const result = runScript(dir, 'prepare-videos.ts');
    expect(result.code, result.output).toBe(0);
    const manifest = await Bun.file(data(dir, 'video-manifest')).json();
    const entry = manifest.covers[`bilibili-${bvid}`];
    expect(entry.url).toBe(`https://www.bilibili.com/video/${bvid}/`);
    expect(entry.variants).toMatchObject([
      { width: 320, height: 569 },
      { width: 640, height: 1138 },
    ]);
    for (const item of [...entry.variants, entry.placeholder]) {
      expect(await sharp(join(dir, 'public', item.src)).metadata()).toMatchObject({
        width: item.width,
        height: item.height,
        format: 'webp',
      });
    }
    expect(await snapshot()).toEqual(before);
  }));

const prepare = (dir: string, ...args: string[]) => runScript(dir, 'prepare-videos.ts', args);
const check = (dir: string) => runScript(dir, 'check-videos.ts');
const saved = (dir: string) => Bun.file(data(dir, 'video-manifest'));
const published = (dir: string, src: string) => Bun.file(join(dir, 'public', src));

test('离线检查发现缺图、坏图和旧索引；换图、删除只清理失去引用的产物', () =>
  withWorkspace(async (dir) => {
    await saveVideos(dir, [video]);
    await image(source(dir), 700, 400);
    expect(prepare(dir).code).toBe(0);
    const before = await saved(dir).text();
    const old = JSON.parse(before).covers[`bilibili-${bvid}`];
    expect(old.variants.map((v: { width: number }) => v.width)).toEqual([480, 700]);
    expect(check(dir).code).toBe(0);
    expect(prepare(dir).code).toBe(0);
    expect(await saved(dir).text()).toBe(before);
    const unrelated = join(dir, 'public/media/covers/unmanaged.webp');
    await image(unrelated);
    const file = published(dir, old.variants[0].src);
    await file.delete();
    expect(check(dir).code).not.toBe(0);
    expect(prepare(dir).code).toBe(0);
    await image(join(dir, 'public', old.variants[0].src), 480, 274);
    expect(check(dir).code).not.toBe(0);
    await image(source(dir), 128, 128);
    expect(check(dir).code).not.toBe(0);
    expect(prepare(dir).code).toBe(0);
    expect(await file.exists()).toBe(false);
    expect(await published(dir, old.placeholder.src).exists()).toBe(false);
    const current = (await saved(dir).json()).covers[`bilibili-${bvid}`];
    expect(current.variants).toMatchObject([{ width: 128, height: 128 }]);
    await saveVideos(dir, []);
    expect(check(dir).code).not.toBe(0);
    expect(prepare(dir).code).toBe(0);
    expect(await published(dir, current.variants[0].src).exists()).toBe(false);
    expect(await Bun.file(unrelated).exists()).toBe(true);
    expect(await Bun.file(source(dir)).exists()).toBe(true);
    expect(check(dir).code).toBe(0);
  }));

// Only the external network is simulated. Run the real commands, cache and Sharp decoder.
async function simulateNetwork(dir: string, mode: string) {
  await Bun.write(join(dir, 'bunfig.toml'), 'preload = ["./network.js"]\n');
  await Bun.write(
    join(dir, 'network.js'),
    `
    const mode=${JSON.stringify(mode)};
    let shortRequests = 0;
    globalThis.fetch=async(input)=>{
      if(mode==='offline') throw Error('offline');
      const url=new URL(input);
      if(url.hostname==='b23.tv'||url.hostname==='v.douyin.com'){
        if(mode==='once' && ++shortRequests > 1) return new Response(null,{status:404});
        const location=mode==='cross'?'https://www.douyin.com/video/123456789':
          mode==='loop'?url.href: mode==='foreign'?'https://example.test/video/123456789':
          url.hostname==='b23.tv'?'${part2}':'https://www.iesdouyin.com/share/video/${douyin}/?tracking=demo';
        return new Response(null,{status:302,headers:{Location:location}});
      }
      if(url.hostname==='api.bilibili.com') return Response.json({code:0,data:{pic:"https://i0.hdslb.com/cover.jpg"}});
      if(url.hostname==='i0.hdslb.com'){
        if(mode==='html') return new Response('<html>失效</html>',{headers:{'Content-Type':'text/html'}});
        if(mode==='broken') return new Response('bad image',{headers:{'Content-Type':'image/jpeg'}});
        if(mode==='oversize') return new Response('too big',{headers:{'Content-Type':'image/jpeg','Content-Length':'90000000'}});
        return new Response(Bun.file('remote.jpg'),{headers:{'Content-Type':'image/jpeg'}});
      }
      throw Error('unexpected request');
    };
  `,
  );
}

test(
  '错误响应不写缓存，坏缓存可恢复，刷新失败保留上次有效封面和清单',
  () =>
    withWorkspace(async (dir) => {
      await saveVideos(dir, [video]);
      await image(join(dir, 'remote.jpg'));
      for (const mode of ['html', 'broken', 'oversize']) {
        await simulateNetwork(dir, mode);
        const failed = prepare(dir);
        expect(failed.code).not.toBe(0);
        expect(failed.output).toContain(bvid);
        expect(await Bun.file(source(dir)).exists()).toBe(false);
        expect(await saved(dir).exists()).toBe(false);
      }
      await Bun.write(source(dir), '<html>错误页</html>');
      await simulateNetwork(dir, 'ok');
      const repaired = prepare(dir);
      expect(repaired.code, repaired.output).toBe(0);
      const before = await saved(dir).text();
      const original = await Bun.file(source(dir)).bytes();
      expect(check(dir).code).toBe(0);
      await simulateNetwork(dir, 'broken');
      const refresh = prepare(dir, '--refresh');
      expect(refresh.code, refresh.output).toBe(0);
      expect(refresh.output).toContain('沿用');
      expect(await saved(dir).text()).toBe(before);
      expect(await Bun.file(source(dir)).bytes()).toEqual(original);
      await simulateNetwork(dir, 'ok');
      await image(join(dir, 'remote.jpg'), 300, 500);
      expect(prepare(dir, '--refresh').code).toBe(0);
      expect(await saved(dir).text()).not.toBe(before);
      expect(check(dir).code).toBe(0);
    }),
  15000,
);

const douyin = '7390123456789012345';
const part2 = `https://www.bilibili.com/video/${bvid}?spm_id_from=example&p=2`;
const clip = {
  title: '灯塔',
  url: `https://www.douyin.com/video/${douyin}?from=share`,
  cover: '灯塔.jpg',
};

test('兼容 BVID 与分 P，保留抖音长 ID，手选封面优先且刷新时不覆盖', () =>
  withWorkspace(async (dir) => {
    await saveVideos(dir, [video, { title: '小路', url: part2 }, clip]);
    await image(source(dir));
    await image(source(dir, clip.cover), 360, 640);
    const original = await Bun.file(source(dir, clip.cover)).bytes();
    await simulateNetwork(dir, 'ok');
    await image(join(dir, 'remote.jpg'), 720, 480);
    const result = prepare(dir, '--refresh');
    expect(result.code, result.output).toBe(0);
    const { covers } = await saved(dir).json();
    expect(Object.values(covers).map((c) => (c as { url: string }).url)).toEqual([
      `https://www.bilibili.com/video/${bvid}/`,
      `https://www.bilibili.com/video/${bvid}/?p=2`,
      `https://www.douyin.com/video/${douyin}`,
    ]);
    expect(covers[`douyin-${douyin}`].variants).toMatchObject([
      { width: 320, height: 569 },
      { width: 360, height: 640 },
    ]);
    expect(await Bun.file(source(dir, clip.cover)).bytes()).toEqual(original);
    expect(check(dir).code).toBe(0);
    const oldCover = covers[`bilibili-${bvid}`].variants[0].src;
    await saveVideos(dir, [{ title: '小路', url: part2 }, clip]);
    expect(prepare(dir).code).toBe(0);
    expect(await published(dir, oldCover).exists()).toBe(true);
    const previous = await saved(dir).text();
    await saveVideos(dir, [{ ...video, cover: 'missing.jpg' }]);
    expect(prepare(dir, '--refresh').code).not.toBe(0);
    expect(await saved(dir).text()).toBe(previous);
  }));

test(
  '展开两平台短链后离线可构建，拒绝循环、跨平台和无效跳转',
  () =>
    withWorkspace(async (dir) => {
      const short = { title: '海岸', url: 'https://b23.tv/abcd?tracking=demo', cover: '海岸.jpg' };
      await image(source(dir, short.cover));
      await image(source(dir, clip.cover), 360, 640);
      await saveVideos(dir, [short, { ...clip, url: 'https://v.douyin.com/xyz-123/' }]);
      for (const mode of ['loop', 'foreign', 'cross']) {
        await simulateNetwork(dir, mode);
        const result = prepare(dir);
        expect(result.code).not.toBe(0);
        expect(result.output).toContain('完整');
        expect(await saved(dir).exists()).toBe(false);
      }
      await simulateNetwork(dir, 'ok');
      const ready = prepare(dir);
      expect(ready.code, ready.output).toBe(0);
      const manifest = await saved(dir).text();
      expect(manifest).not.toContain('tracking');
      expect(manifest).toContain(`https://www.bilibili.com/video/${bvid}/?p=2`);
      expect(manifest).toContain(`https://www.douyin.com/video/${douyin}`);
      await simulateNetwork(dir, 'offline');
      expect(check(dir).code).toBe(0);
      expect(prepare(dir).code).toBe(0);
      expect(await saved(dir).text()).toBe(manifest);
      await saveVideos(dir, [short, { title: '重复', url: part2 }]);
      expect(prepare(dir).output).toContain('重复');
      await saveVideos(dir, [{ ...short, url: 'https://b23.tv/not-cached' }]);
      expect(check(dir).code).not.toBe(0);
      expect(await saved(dir).text()).toBe(manifest);
    }),
  15000,
);

test('空白、错误链接、错误元数据、越界封面和重复目的地均无法发布', () => {
  for (const value of [
    null,
    '',
    {},
    { bvid: ' ' },
    { ...video, title: '  ' },
    { ...clip, url: ' ' },
    { ...video, bvid: 'BV' },
    { ...clip, durationSec: 0 },
    { ...clip, date: '2026-02-29' },
    { ...clip, cover: '../a.jpg' },
    { ...clip, cover: 'a\\b.jpg' },
    { ...clip, cover: '/tmp/cover.jpg' },
    ...[
      'http://www.douyin.com/video/1234',
      'https://www.douyin.com.invalid/video/1234',
      'https://www.douyin.com/video/1.2',
      'https://www.douyin.com:4433/video/2',
      `https://www.bilibili.com/video/${bvid}/?p=0`,
      `${part2}&p=1`,
    ].map((url) => ({ ...clip, url })),
  ]) {
    expect(() => resolveVideos([value])).toThrow();
  }
  expect(() =>
    resolveVideos([video, { title: '重复', url: `https://www.bilibili.com/video/${bvid}/?p=1` }]),
  ).toThrow('重复');
});

test('一批中有手选封面缺失，不留下半套新图，自动缓存与上次发布保持一致', () =>
  withWorkspace(async (dir) => {
    await saveVideos(dir, [video]);
    await image(source(dir));
    await simulateNetwork(dir, 'ok');
    await image(join(dir, 'remote.jpg'), 800, 600);
    expect(prepare(dir).code).toBe(0);
    const previous = await saved(dir).text();
    const cache = await Bun.file(source(dir)).bytes();
    const files = () =>
      Array.from(new Bun.Glob('public/media/covers/*').scanSync({ cwd: dir })).sort();
    const oldFiles = files();
    await saveVideos(dir, [video, clip]);
    const failure = prepare(dir, '--refresh');
    expect(failure.code).not.toBe(0);
    expect(failure.output).toContain(clip.cover);
    expect(await saved(dir).text()).toBe(previous);
    expect(await Bun.file(source(dir)).bytes()).toEqual(cache);
    expect(files()).toEqual(oldFiles);
  }));

test('同批分 P 共用短链只展开一次，保留各自分 P，后续导入可离线复用', () =>
  withWorkspace(async (dir) => {
    await simulateNetwork(dir, 'once');
    await image(source(dir), 480, 270);
    await saveVideos(dir, [
      { title: '第一段', url: 'https://b23.tv/abcd?p=1' },
      { title: '第二段', url: 'https://b23.tv/abcd/?from=share' },
      { title: '第三段', url: 'https://b23.tv/abcd?p=3' },
    ]);
    const result = prepare(dir);
    expect(result.code, result.output).toBe(0);
    const before = await saved(dir).text();
    const { redirects, covers } = JSON.parse(before);
    const base = `https://www.bilibili.com/video/${bvid}/`;
    expect(redirects).toEqual({ 'https://b23.tv/abcd': `${base}?p=2` });
    expect(Object.values(covers).map((c) => (c as { url: string }).url)).toEqual([
      base,
      `${base}?p=2`,
      `${base}?p=3`,
    ]);
    await simulateNetwork(dir, 'offline');
    expect(prepare(dir).code).toBe(0);
    expect(check(dir).code).toBe(0);
    expect(await saved(dir).text()).toBe(before);
  }));

test('短链指定的分 P 优先于解析结果，改用完整链接后检查能识别旧跳转记录', () =>
  withWorkspace(async (dir) => {
    await simulateNetwork(dir, 'ok');
    await image(source(dir));
    await saveVideos(dir, [{ title: '第三段', url: 'https://b23.tv/abcd?p=3&tracking=demo' }]);
    expect(prepare(dir).code).toBe(0);
    const expected = `https://www.bilibili.com/video/${bvid}/?p=3`;
    expect(await saved(dir).text()).toContain(expected);
    expect(check(dir).code).toBe(0);
    await saveVideos(dir, [{ title: '第三段', url: expected }]);
    expect(check(dir).code).not.toBe(0);
    expect(prepare(dir).code).toBe(0);
    expect((await saved(dir).json()).redirects).toEqual({});
    expect(check(dir).code).toBe(0);
  }));

test('影像关联使用相册目录名，允许多条作品指向同一本相册，失效引用会阻止导入和构建', () =>
  withWorkspace(async (dir) => {
    const album = { slug: 'coast', title: '海边' };
    const entries = [
      { ...video, albumSlug: album.slug },
      { ...clip, albumSlug: album.slug },
      { title: '独立作品', url: part2 },
    ];
    await saveVideos(dir, entries);
    await image(source(dir), 480, 270);
    await image(source(dir, clip.cover), 270, 480);
    const albums = data(dir, 'albums');
    await Bun.write(albums, JSON.stringify({ albums: [album] }));
    const prepared = prepare(dir);
    expect(prepared.code, prepared.output).toBe(0);
    expect(check(dir).code).toBe(0);
    const original = await saved(dir).text();
    expect(JSON.parse(original).covers[`douyin-${douyin}`].placeholder).toMatchObject({
      width: 28,
      height: 50,
    });
    expect(resolveVideos(entries, {}, [album]).map((v) => v.album)).toEqual([
      album,
      album,
      undefined,
    ]);
    await Bun.write(albums, '{"albums":[]}');
    for (const result of [check(dir), prepare(dir)]) {
      expect(result.code).not.toBe(0);
      expect(result.output).toContain('videos[0]');
      expect(result.output).toContain('albumSlug');
    }
    for (const albumSlug of ['', ' ', null, 1, ['coast'], '../coast']) {
      expect(() => resolveVideos([{ ...video, albumSlug }])).toThrow('albumSlug');
    }
    expect(await saved(dir).text()).toBe(original);
  }));
