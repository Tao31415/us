import { expect, test } from 'bun:test';
import { mkdir, readdir, stat, symlink, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { runScript, withWorkspace } from './workspace';

async function photo(
  dir: string,
  name: string,
  width = 96,
  height = 64,
  orientation = 1,
  date?: string,
) {
  const file = join(dir, 'input', name);
  await mkdir(dirname(file), { recursive: true });
  const image = sharp({
    create: { width, height, channels: 3, background: '#5588cc' },
  }).withMetadata({ orientation });
  if (date) image.withExifMerge({ IFD2: { DateTimeOriginal: `${date} 13:45:00` } });
  await image.jpeg().toFile(file);
}

function media(dir: string, script = 'optimize-images.ts') {
  return runScript(dir, script, [], { MEDIA_DIR: join(dir, 'input') });
}

async function setup(dir: string) {
  await Bun.write(
    join(dir, 'src/data/site.json'),
    JSON.stringify({
      hero: {
        slides: [
          { image: 'hero/first.jpg', focus: 'left', mobileFocus: '65% 50%', grayscale: 0.5 },
        ],
      },
    }),
  );
  await Bun.write(join(dir, 'src/data/albums.json'), JSON.stringify({ albums: [] }));
  await photo(dir, 'hero/first.jpg');
  await photo(dir, 'photos/demo/photo.jpg');
  const result = media(dir);
  expect(result.code).toBe(0);
}

test('源目录只剩竖图或方图时，生成脚本在改写配置或删除已有横图之前失败', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    const site = Bun.file(join(dir, 'src/data/site.json'));
    const manifest = Bun.file(join(dir, 'src/data/media-manifest.json'));
    const before = await site.text();
    const previous = await manifest.text();
    const hero = JSON.parse(previous).hero['hero/first.jpg'];
    await photo(dir, 'hero/first.jpg', 64, 96);
    await photo(dir, 'hero/square.jpg', 64, 64);
    const result = media(dir);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain('没有可用的横图');
    expect(await site.text()).toBe(before);
    expect(await manifest.text()).toBe(previous);
    for (const path of [hero.src, hero.srcSmall, hero.placeholder]) {
      expect(await Bun.file(join(dir, 'public', path)).exists()).toBe(true);
    }
  }));

test('中间档从源图直接生成并在源图不足 960px 时不放大', () =>
  withWorkspace(async (dir) => {
    await mkdir(join(dir, 'src/data'), { recursive: true });
    await Bun.write(join(dir, 'src/data/site.json'), JSON.stringify({ hero: { slides: [] } }));
    await Bun.write(join(dir, 'src/data/albums.json'), JSON.stringify({ albums: [] }));
    await photo(dir, 'hero/first.jpg', 1200, 800);
    await photo(dir, 'photos/demo/wide.jpg', 2400, 1600);
    await photo(dir, 'photos/demo/small.jpg', 480, 320);
    expect(media(dir).code).toBe(0);
    const manifest = await Bun.file(join(dir, 'src/data/media-manifest.json')).json();
    const wide = manifest.photos.demo['wide.jpg'];
    const small = manifest.photos.demo['small.jpg'];
    expect(wide).toMatchObject({ mediumWidth: 960, mediumHeight: 640, width: 1800, height: 1200 });
    expect(small).toMatchObject({ mediumWidth: 480, mediumHeight: 320, width: 480, height: 320 });
    expect(wide.medium).toContain('-medium.webp');
    expect(await Bun.file(join(dir, 'public', wide.medium)).exists()).toBe(true);
  }));

test('按 EXIF 显示方向校验横图，按拍摄日期追加新图并保留已有顺序与手填字段', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    await photo(dir, 'hero/a.jpg', 96, 64, 1, '2024:05:02');
    await photo(dir, 'hero/z.jpg', 64, 96, 6, '2024:05:01');
    await photo(dir, 'hero/p.jpg', 96, 64, 8);
    await photo(dir, 'hero/s.jpg', 80, 80);
    expect(media(dir).code).toBe(0);
    const site = await Bun.file(join(dir, 'src/data/site.json')).json();
    expect(site.hero.slides).toEqual([
      { image: 'hero/first.jpg', focus: 'left', mobileFocus: '65% 50%', grayscale: 0.5 },
      { image: 'hero/z.jpg', focus: 'center', grayscale: 0 },
      { image: 'hero/a.jpg', focus: 'center', grayscale: 0 },
    ]);
    const manifest = await Bun.file(join(dir, 'src/data/media-manifest.json')).json();
    expect(manifest.hero['hero/z.jpg']).toMatchObject({
      date: '2024-05-01',
      width: 96,
      height: 64,
    });
    expect(manifest.photos.demo['photo.jpg']).toMatchObject({
      medium: expect.stringContaining('-medium.webp'),
      mediumWidth: 96,
      mediumHeight: 64,
    });
    expect(
      await Bun.file(join(dir, 'public', manifest.photos.demo['photo.jpg'].medium)).exists(),
    ).toBe(true);
    expect(media(dir, 'check-hero.ts').code).toBe(0);
    await photo(dir, 'hero/first.jpg', 96, 64, 6);
    const invalid = media(dir, 'check-hero.ts');
    expect(invalid.code).not.toBe(0);
    expect(invalid.output).toContain('竖图');
  }));

test('无 MEDIA_DIR 不改写已发布数据，空相册源触发防清空保护', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    const config = ['albums', 'site', 'media-manifest'].map((name) =>
      join(dir, 'src/data', `${name}.json`),
    );
    const snapshot = () => Promise.all(config.map((file) => Bun.file(file).text()));
    const before = await snapshot();
    expect(runScript(dir, 'optimize-images.ts').code).toBe(0);
    expect(await snapshot()).toEqual(before);
    await unlink(join(dir, 'input/photos/demo/photo.jpg'));
    const result = media(dir);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain('缺失或为空');
    expect(await snapshot()).toEqual(before);
  }));

test('相册增删同步保留标题、图注和顺序，清理废弃图片，重复运行结果稳定', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    const list = join(dir, 'src/data/albums.json');
    const manifest = join(dir, 'src/data/media-manifest.json');
    const initial = await Bun.file(list).json();
    const demo = initial.albums[0];
    demo.title = '旅行';
    demo.photos[0].caption = '云海';
    demo.photos.push({ file: 'gone.jpg' });
    initial.albums.push({ slug: 'gone', photos: [{ file: 'deleted.jpg' }] });
    await Bun.write(list, JSON.stringify(initial));
    const obsolete = join(dir, 'public/media/photos/demo/obsolete.webp');
    await Bun.write(obsolete, 'stale');
    const obsoleteMedium = join(dir, 'public/media/photos/demo/obsolete-medium.webp');
    await Bun.write(obsoleteMedium, 'stale');
    await photo(dir, 'photos/demo/added.jpg', 48, 72, 1, '2024:02:29');
    await photo(dir, 'photos/abc/another.jpg');
    expect(media(dir).code).toBe(0);
    const saved = await Bun.file(list).text();
    const metadata = await Bun.file(manifest).text();
    const { albums } = JSON.parse(saved);
    expect(albums.map((a: { slug: string }) => a.slug)).toEqual(['demo', 'abc']);
    expect(albums[0]).toMatchObject({
      title: '旅行',
      cover: 'photo.jpg',
      photos: [{ file: 'added.jpg' }, { file: 'photo.jpg', caption: '云海' }],
    });
    expect(JSON.parse(metadata).photos.demo['added.jpg'].date).toBe('2024-02-29');
    expect(await Bun.file(obsolete).exists()).toBe(false);
    expect(await Bun.file(obsoleteMedium).exists()).toBe(false);
    expect(media(dir).code).toBe(0);
    expect(await Bun.file(list).text()).toBe(saved);
    expect(await Bun.file(manifest).text()).toBe(metadata);
  }));

test('相册文案按有效字段覆盖，新相册导入标题，保留已有顺序、封面、图注和其他字段', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    const config = join(dir, 'src/data/albums.json');
    const initial = await Bun.file(config).json();
    const demo = initial.albums[0];
    Object.assign(demo, {
      title: '旧标题',
      description: '旧描述',
      no: '09',
      tags: ['旧'],
      custom: 1,
    });
    Object.assign(demo.photos[0], { caption: '云海', alt: '清晨' });
    await Bun.write(config, JSON.stringify(initial));
    await photo(dir, 'photos/demo/added.jpg');
    const index = join(dir, 'input/photos/demo/index.json');
    const source = JSON.stringify({
      title: '  新标题  ',
      description: '   ',
      no: '',
      date: '2026.12',
      tags: [' 旅行 ', '海边'],
      slug: 'jump',
      cover: 'added.jpg',
      photos: [],
      custom: 2,
      unexpected: 'ignored',
    });
    await Bun.write(index, source);
    await photo(dir, 'photos/abc/a.jpg');
    await Bun.write(
      join(dir, 'input/photos/abc/index.json'),
      '{"title":"海边漫步","description":""}',
    );
    await Bun.write(join(dir, 'input/photos/empty/index.json'), '{"title":"仅文案"}');
    const result = media(dir);
    expect(result.code).toBe(0);
    expect(result.output).toContain('bun run build:font');
    const saved = await Bun.file(config).text();
    const { albums } = JSON.parse(saved);
    expect(albums).toEqual([
      {
        slug: 'demo',
        title: '新标题',
        description: '旧描述',
        date: '2026.12',
        no: '09',
        tags: ['旅行', '海边'],
        custom: 1,
        cover: 'photo.jpg',
        photos: [{ file: 'added.jpg' }, { file: 'photo.jpg', caption: '云海', alt: '清晨' }],
      },
      {
        slug: 'abc',
        title: '海边漫步',
        description: '',
        date: '',
        no: '',
        tags: [],
        cover: 'a.jpg',
        photos: [{ file: 'a.jpg' }],
      },
    ]);
    expect(await Bun.file(index).text()).toBe(source);
    expect(media(dir).output).not.toContain('bun run build:font');
    expect(await Bun.file(config).text()).toBe(saved);
    await unlink(index);
    expect(media(dir).code).toBe(0);
    expect(await Bun.file(config).text()).toBe(saved);
  }));

test('相册文案解析错误、无效字段和空值保留旧数据，错误不泄露文案，合法字段继续同步', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    const index = join(dir, 'input/photos/demo/index.json');
    const config = join(dir, 'src/data/albums.json');
    await Bun.write(index, '{"title":"原名","tags":["原标签"],"no":"08","description":"原文"}');
    expect(media(dir).code).toBe(0);
    const saved = await Bun.file(config).text();
    for (const broken of ['{"title":"不可出现在日志中"', '[]', 'null']) {
      await Bun.write(index, broken);
      const result = media(dir);
      expect(result.code).toBe(0);
      expect(result.output).toContain('photos/demo/index.json');
      expect(result.output).not.toContain('不可出现在日志中');
      expect(await Bun.file(config).text()).toBe(saved);
    }
    await Bun.write(index, '{"title":42,"no":null,"description":"新文案","tags":["新",5]}');
    const mixed = media(dir);
    expect(mixed.code).toBe(0);
    expect(mixed.output).toContain('photos/demo/index.json');
    expect(mixed.output).not.toContain('bun run build:font');
    expect((await Bun.file(config).json()).albums[0]).toMatchObject({
      title: '原名',
      no: '08',
      description: '新文案',
      tags: ['原标签'],
    });
    await Bun.write(index, '{"title":" ","tags":[]}');
    expect(media(dir).code).toBe(0);
    expect((await Bun.file(config).json()).albums[0].tags).toEqual(['原标签']);
  }));

test('忽略隐藏相册、伴随文件和符号链接，隐藏照片不能绕过防清空检查', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    const root = join(dir, 'input/photos');
    await photo(dir, 'photos/.cache/ignored.jpg');
    await Bun.write(join(root, 'demo/._index.json'), '{"title":"隐藏文件"}');
    await Bun.write(join(root, 'demo/._photo.jpg'), 'not a photo');
    await Bun.write(join(dir, 'outside.json'), '{"title":"外部文案"}');
    await symlink(join(dir, 'outside.json'), join(root, 'demo/index.json'));
    await symlink(join(root, '.cache'), join(root, 'linked'));
    const config = join(dir, 'src/data/albums.json');
    const saved = await Bun.file(config).text();
    expect(media(dir).code).toBe(0);
    expect(await Bun.file(config).text()).toBe(saved);
    const manifest = await Bun.file(join(dir, 'src/data/media-manifest.json')).json();
    expect(Object.keys(manifest.photos)).toEqual(['demo']);
    await unlink(join(root, 'demo/photo.jpg'));
    const result = media(dir);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain('缺失或为空');
    expect(await Bun.file(config).text()).toBe(saved);
  }));

test('只读预览不动已有文件，逐相册增减和文案变更与正式同步一致', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    const config = join(dir, 'src/data/albums.json');
    const initial = await Bun.file(config).json();
    initial.albums[0].photos.push({ file: 'old.jpg' });
    initial.albums.push({ slug: 'gone', title: '旧相册', photos: [{ file: 'deleted.jpg' }] });
    await Bun.write(config, JSON.stringify(initial));
    await Bun.write(join(dir, 'input/photos/demo/index.json'), '{"description":"此文案不应输出"}');
    await Bun.write(join(dir, 'public/media/photos/gone/old.webp'), 'stale');
    await photo(dir, 'photos/demo/new.jpg');
    await photo(dir, 'photos/travel/extra.jpg');
    const snapshot = async () => {
      const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) =>
        e.isFile(),
      );
      return Promise.all(
        files
          .map((e) => join(e.parentPath, e.name))
          .sort()
          .map(async (file) => [
            file,
            (await stat(file)).mtimeMs,
            Bun.hash(await Bun.file(file).bytes()),
          ]),
      );
    };
    const preview = () =>
      runScript(dir, 'optimize-images.ts', ['--preview'], { MEDIA_DIR: join(dir, 'input') });
    const before = await snapshot();
    const report = preview();
    expect(report.code).toBe(0);
    const summary = '相册 +1 -1，照片 +2 -2';
    expect(report.output).toContain(summary);
    expect(report.output).toContain('更新 demo（照片 +1 -1，文案 description）');
    expect(report.output).toContain('新增 travel（照片 +1 -0）');
    expect(report.output).toContain('移除 gone（照片 -1）');
    expect(report.output).not.toContain('此文案不应输出');
    expect(report.output).toContain('bun run build:font');
    expect(await snapshot()).toEqual(before);
    const result = media(dir);
    expect(result.code).toBe(0);
    expect(result.output).toContain(summary);
    expect(preview().output).toContain('相册 +0 -0，照片 +0 -0');
    expect(preview().output).not.toContain('bun run build:font');
  }));

test('预览跳过解码、拒绝缺失的源目录及拼错的参数', () =>
  withWorkspace(async (dir) => {
    const env = { MEDIA_DIR: join(dir, 'input') };
    const preview = () => runScript(dir, 'optimize-images.ts', ['--preview'], env);
    expect(preview().code).not.toBe(0);
    await Bun.write(join(dir, 'input/photos/demo/fake.jpg'), 'synthetic');
    expect(preview().code).toBe(0);
    expect(runScript(dir, 'optimize-images.ts', ['--prevew'], env).code).not.toBe(0);
    expect(await Bun.file(join(dir, 'src/data/albums.json')).exists()).toBe(false);
  }));

test('EXIF 逐项跳过空白和不存在的日期，保留有效备选与闰日', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    for (const [name, original] of Object.entries({
      blank: '    :  :  ',
      invalid: '2025:02:29',
      leap: '2024:02:29',
      none: '0000:00:00',
    })) {
      await sharp({ create: { width: 96, height: 64, channels: 3, background: '#5588cc' } })
        .withExifMerge({
          IFD2: {
            DateTimeOriginal: `${original} 12:00:00`,
            DateTimeDigitized: name === 'none' ? '2024:13:01 12:00:00' : '2024:05:20 12:00:00',
          },
        })
        .jpeg()
        .toFile(join(dir, 'input/photos/demo', `${name}.jpg`));
    }
    expect(media(dir).code).toBe(0);
    const photos = (await Bun.file(join(dir, 'src/data/media-manifest.json')).json()).photos.demo;
    expect(photos['invalid.jpg'].date).toBe('2024-05-20');
    expect(photos['blank.jpg'].date).toBe('2024-05-20');
    expect(photos['leap.jpg'].date).toBe('2024-02-29');
    expect(photos['none.jpg'].date).toBeUndefined();
  }));

test('照片源完整同步不重写视频清单，不清除视频封面或其他目录', () =>
  withWorkspace(async (dir) => {
    await setup(dir);
    const paths = [
      'src/data/video-manifest.json',
      'public/media/covers/kept.webp',
      'public/media/other/kept.webp',
    ];
    for (const file of paths) await Bun.write(join(dir, file), 'untouched');
    await photo(dir, 'photos/demo/more.jpg');
    expect(media(dir).code).toBe(0);
    for (const file of paths) expect(await Bun.file(join(dir, file)).text()).toBe('untouched');
  }));
