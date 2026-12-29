import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp, { type Sharp } from 'sharp';
import { isCalendarDate } from '../src/lib/calendar.ts';
import { runPool, WORKERS } from './pool.ts';
import { formatSize, progressDone, progressItem, progressStart, StepTimer } from './progress.ts';

const execFileAsync = promisify(execFile);
const timer = new StepTimer();
// 按文件并行处理，每个 sharp 管线只用 1 个 libvips 线程，避免多线程过度订阅
sharp.concurrency(1);

interface ImageMeta {
  width: number;
  height: number;
}

interface HeroEntry {
  src: string;
  srcSmall: string;
  placeholder: string;
  width: number;
  height: number;
  smallWidth: number;
  smallHeight: number;
  /** EXIF 拍摄日期 YYYY-MM-DD */
  date?: string;
}

interface CoverEntry {
  src: string;
  width: number;
  height: number;
}

interface PhotoEntry {
  thumb: string;
  large: string;
  placeholder: string;
  width: number;
  height: number;
  thumbWidth: number;
  thumbHeight: number;
  aspect: number;
  /** EXIF 拍摄日期 YYYY-MM-DD（日历按这个分组） */
  date?: string;
}

interface Manifest {
  hero: Record<string, HeroEntry>;
  covers: Record<string, CoverEntry>;
  photos: Record<string, Record<string, PhotoEntry>>;
}

const root = process.cwd();
// hero / 相册原图源目录：仓库外（MEDIA_DIR，不进 git）。缺失时视为「CI 场景」，
// 直接沿用已入库的 public/media 产物与清单。
const userMediaRoot = process.env.MEDIA_DIR ? path.resolve(process.env.MEDIA_DIR) : null;
// B 站封面由 fetch-bili-covers 拉取并入库，固定从仓库内读取
const repoCovers = path.join(root, 'src/media/covers');
const outRoot = path.join(root, 'public/media');
const manifestPath = path.join(root, 'src/data/media-manifest.json');
const albumsPath = path.join(root, 'src/data/albums.json');
const sitePath = path.join(root, 'src/data/site.json');
const HEIC_EXTS = new Set(['.heic', '.heif']);
const EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff', ...HEIC_EXTS]);

const manifest: Manifest = { hero: {}, covers: {}, photos: {} };
const generated = new Set<string>();

function isImage(name: string): boolean {
  // 跳过 macOS 在 exFAT/FAT 等卷上生成的 ._ AppleDouble 资源叉文件（不是图片）
  if (name.startsWith('.')) return false;
  return EXTS.has(path.extname(name).toLowerCase());
}

/** 源目录缺失时返回空列表（CI 上只有入库产物） */
async function listImages(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && isImage(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    console.warn(`[media] 源目录不存在，跳过: ${dir}`);
    return [];
  }
}

/** HEIC/HEIF 解码：sharp 内置的 libheif 没有 HEVC 解码器，先用系统工具转成 JPEG */
async function transcodeHeic(file: string): Promise<Buffer> {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'us-heic-'));
  const tmpJpeg = path.join(tmpDir, 'out.jpg');
  try {
    if (process.platform === 'darwin') {
      // macOS 自带 sips（ImageIO），保留 EXIF 方向信息，后续 sharp().rotate() 会摆正
      await execFileAsync('sips', [
        '-s',
        'format',
        'jpeg',
        '-s',
        'formatOptions',
        '95',
        file,
        '--out',
        tmpJpeg,
      ]);
    } else {
      // 其它平台走 ffmpeg（内置 HEVC 解码器）
      await execFileAsync('ffmpeg', [
        '-y',
        '-v',
        'error',
        '-i',
        file,
        '-frames:v',
        '1',
        '-q:v',
        '1',
        tmpJpeg,
      ]);
    }
    return await readFile(tmpJpeg);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

/** 从 EXIF 取拍摄日期（DateTimeOriginal → DateTimeDigitized → DateTime），返回 YYYY-MM-DD */
function exifDate(exif?: Buffer): string | undefined {
  if (!exif || exif.length < 14) return undefined;
  const tiff = exif.subarray(0, 6).toString('latin1') === 'Exif\0\0' ? exif.subarray(6) : exif;
  if (tiff.length < 8) return undefined;
  const order = tiff.subarray(0, 2).toString('latin1');
  if (order !== 'II' && order !== 'MM') return undefined;
  const le = order === 'II';
  const u16 = (o: number) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  if (u16(2) !== 42) return undefined;

  const readIfd = (offset: number) => {
    const tags = new Map<number, { count: number; valueOffset: number }>();
    if (offset + 2 > tiff.length) return tags;
    const count = u16(offset);
    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12;
      if (entry + 12 > tiff.length) break;
      tags.set(u16(entry), { count: u32(entry + 4), valueOffset: entry + 8 });
    }
    return tags;
  };
  const readString = (tags: Map<number, { count: number; valueOffset: number }>, tag: number) => {
    const info = tags.get(tag);
    if (!info) return undefined;
    const start = info.count > 4 ? u32(info.valueOffset) : info.valueOffset;
    if (start + info.count > tiff.length) return undefined;
    return tiff
      .subarray(start, start + info.count)
      .toString('latin1')
      .replace(/\0+$/, '');
  };

  const ifd0 = readIfd(u32(4));
  const exifPointer = ifd0.get(0x8769);
  const exifIfd = exifPointer ? readIfd(u32(exifPointer.valueOffset)) : new Map();
  for (const raw of [
    readString(exifIfd, 0x9003),
    readString(exifIfd, 0x9004),
    readString(ifd0, 0x0132),
  ]) {
    const match = raw?.match(/^(\d{4}):(\d{2}):(\d{2})(?:\s|$)/);
    if (!match) continue;
    const date = `${match[1]}-${match[2]}-${match[3]}`;
    if (isCalendarDate(date)) return date;
  }
  return undefined;
}

interface AlbumPhotoConfig {
  file: string;
  [key: string]: unknown;
}

interface AlbumConfig {
  slug: string;
  title?: string;
  cover?: string;
  photos: AlbumPhotoConfig[];
  [key: string]: unknown;
}

/** 默认封面取第一张横图（width > height）；全为竖图时回退第一张。主页卡片会在每次页面加载时随机挑横图 */
function pickLandscapeCover(slug: string, files: string[], preferred?: string): string {
  const isLandscape = (file: string) => {
    const media = manifest.photos[slug]?.[file];
    return Boolean(media && media.width > media.height);
  };
  if (preferred && files.includes(preferred) && isLandscape(preferred)) return preferred;
  return files.find(isLandscape) ?? files[0] ?? '';
}

/**
 * 根据本次实际处理的相册/照片同步 src/data/albums.json：
 * - 源目录里已删除的相册、照片从配置中移除，新增的自动补上
 * - 已有相册的顺序与手填字段（title/date/description/tags/caption 等）原样保留
 * - 新相册的 title/no/date/tags/description 留空待手填
 */
async function syncAlbums(): Promise<void> {
  let existing: AlbumConfig[] = [];
  let prevText = '';
  try {
    prevText = await readFile(albumsPath, 'utf8');
    const parsed = JSON.parse(prevText) as { albums?: AlbumConfig[] };
    existing = Array.isArray(parsed.albums) ? parsed.albums : [];
  } catch (err) {
    // 文件不存在就新建；存在但解析失败时不能覆盖用户手写的配置
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  const existingBySlug = new Map(existing.map((album) => [album.slug, album]));
  // 空目录（还没放照片）不算相册
  const slugs = Object.keys(manifest.photos)
    .filter((slug) => Object.keys(manifest.photos[slug]).length > 0)
    .sort();
  const slugSet = new Set(slugs);
  // 保留已有相册顺序，新相册按目录名排序追加
  const orderedSlugs = [
    ...existing.map((album) => album.slug).filter((slug) => slugSet.has(slug)),
    ...slugs.filter((slug) => !existingBySlug.has(slug)),
  ];

  let addedAlbums = 0;
  let removedAlbums = 0;
  let addedPhotos = 0;
  let removedPhotos = 0;
  const albums: AlbumConfig[] = orderedSlugs.map((slug) => {
    const files = Object.keys(manifest.photos[slug]).sort();
    const prev = existingBySlug.get(slug);
    const cover = pickLandscapeCover(slug, files, prev?.cover);
    if (!prev) {
      addedAlbums++;
      addedPhotos += files.length;
      return {
        slug,
        no: '',
        date: '',
        tags: [],
        title: '',
        description: '',
        cover,
        photos: files.map((file) => ({ file })),
      };
    }

    const prevPhotos = Array.isArray(prev.photos) ? prev.photos : [];
    const fileSet = new Set(files);
    for (const photo of prevPhotos) {
      if (!fileSet.has(photo.file)) removedPhotos++;
    }
    const prevByFile = new Map(prevPhotos.map((photo) => [photo.file, photo]));
    const photos = files.map((file) => {
      const kept = prevByFile.get(file);
      if (!kept) addedPhotos++;
      return kept ?? { file };
    });
    return { ...prev, cover, photos };
  });
  removedAlbums = existing.filter((album) => !slugSet.has(album.slug)).length;

  const text = `${JSON.stringify({ albums }, null, 2)}\n`;
  if (text !== prevText) {
    await writeFile(albumsPath, text);
  }
  console.log(
    `[albums] 同步 src/data/albums.json：相册 +${addedAlbums} -${removedAlbums}，照片 +${addedPhotos} -${removedPhotos}`,
  );
}

interface HeroCandidate {
  image: string;
  date?: string;
}

interface HeroSlideConfig {
  image: string;
  grayscale?: number;
  focus?: string;
  mobileFocus?: string;
  [key: string]: unknown;
}

interface SiteConfig {
  hero?: {
    slides?: HeroSlideConfig[];
    grayscale?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/**
 * 根据实际 hero 横图同步 site.json 的 hero.slides：
 * - 源目录里已删除的、或变成非横图的照片从 slides 移除
 * - 新增的横图自动补上（按 EXIF 日期、文件名排序），默认 grayscale/focus
 * - 已有 slide 的顺序和手填字段（grayscale/focus 等）原样保留，其余 site.json 字段不动
 */
async function syncHeroSlides(candidates: HeroCandidate[], skipped: string[]): Promise<void> {
  let site: SiteConfig = {};
  try {
    site = JSON.parse(await readFile(sitePath, 'utf8')) as SiteConfig;
  } catch (err) {
    // 文件不存在就新建；存在但解析失败时不能覆盖用户手写的配置
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const existingSlides = Array.isArray(site.hero?.slides) ? site.hero.slides : [];
  const candidateImages = new Set(candidates.map((c) => c.image));
  const existingImages = new Set(existingSlides.map((slide) => slide.image));
  const kept = existingSlides.filter((slide) => candidateImages.has(slide.image));
  const added = candidates
    .filter((c) => !existingImages.has(c.image))
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.image.localeCompare(b.image))
    .map((c) => ({ image: c.image, grayscale: site.hero?.grayscale ?? 0, focus: 'center' }));
  const slides = [...kept, ...added];
  const changed =
    slides.length !== existingSlides.length ||
    slides.some((slide, i) => slide !== existingSlides[i]);

  if (changed) {
    if (!site.hero) site.hero = {};
    site.hero.slides = slides;
    await writeFile(sitePath, `${JSON.stringify(site, null, 2)}\n`);
  }
  const removed = existingSlides.length - kept.length;
  console.log(
    `[hero] 同步 site.json hero.slides：新增 ${added.length}，移除 ${removed}，当前 ${slides.length} 张${changed ? '' : '（无变化）'}`,
  );
  if (skipped.length > 0) {
    console.log(`[hero] 跳过非横图（不加入 slides）：${skipped.join('、')}`);
  }
}

/** 惰性输入加载器：同一个源图的 thumb/large/lqip 共用一次 HEIC 转码 */
function inputLoader(file: string, bytes: Buffer): () => Promise<Buffer> {
  let cached: Promise<Buffer> | undefined;
  return () => {
    cached ??= HEIC_EXTS.has(path.extname(file).toLowerCase())
      ? transcodeHeic(file)
      : Promise.resolve(bytes);
    return cached;
  };
}

const inFlight = new Map<string, Promise<ImageMeta>>();
/** 按 public/media 下的相对目录累计产物体积（字节） */
const outputBytes = new Map<string, number>();

function recordSize(file: string, bytes: number): void {
  const dir = path.dirname(path.relative(outRoot, file));
  outputBytes.set(dir, (outputBytes.get(dir) ?? 0) + bytes);
}

async function ensureOutput(
  file: string,
  loadInput: () => Promise<Buffer>,
  build: (input: Buffer) => Sharp,
): Promise<ImageMeta> {
  // 不同源图内容完全相同时输出文件名相同，复用同一个生成任务避免并发写冲突
  const pending = inFlight.get(file);
  if (pending) return pending;
  const task = (async (): Promise<ImageMeta> => {
    await mkdir(path.dirname(file), { recursive: true });
    try {
      const info = await stat(file);
      if (info.size > 0) {
        generated.add(path.relative(outRoot, file));
        recordSize(file, info.size);
        return (await sharp(file).metadata()) as ImageMeta;
      }
    } catch {
      // generate
    }
    // 直接在输入上构建管线，不用 pipe：pipe 会丢失 EXIF 方向，.rotate() 无法自动摆正
    const input = await loadInput();
    const meta = await build(input).toFile(file);
    generated.add(path.relative(outRoot, file));
    recordSize(file, meta.size);
    return meta;
  })();
  inFlight.set(file, task);
  try {
    return await task;
  } finally {
    inFlight.delete(file);
  }
}

async function walk(dir: string): Promise<string[]> {
  let files: string[] = [];
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) files = files.concat(await walk(full));
      else files.push(full);
    }
  } catch {
    // ignore
  }
  return files;
}

/** 封面：仓库内 src/media/covers → WebP（两条路径共用） */
async function processCovers(): Promise<void> {
  const coverDir = 'src/media/covers';
  const names = await listImages(repoCovers);
  const startedAt = progressStart('media', coverDir, names.length);
  let done = 0;
  await runPool(names, async (name) => {
    const src = path.join(repoCovers, name);
    const bytes = await readFile(src);
    const hashPrefix = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    const bvid = path.parse(name).name;
    const fileName = `${bvid}-${hashPrefix}.webp`;
    const out = path.join(outRoot, 'covers', fileName);
    const meta = await ensureOutput(out, inputLoader(src, bytes), (input) =>
      sharp(input, { failOn: 'none' })
        .rotate()
        .resize(640, 360, { fit: 'cover', position: 'attention' })
        .webp({ quality: 80 }),
    );
    manifest.covers[bvid] = {
      src: `media/covers/${fileName}`,
      width: meta.width,
      height: meta.height,
    };
    progressItem('media', coverDir, name, ++done, names.length);
  });
  progressDone('media', coverDir, names.length, '张', startedAt, outputBytes.get('covers'));
}

// 无源目录（CI / 换机器 / MEDIA_DIR 路径不存在）：hero 与相册产物已入库，跳过生成，
// 仅处理仓库内的 B 站封面后退出（不清产物、不覆盖清单/site.json/albums.json）
timer.step('扫描 MEDIA_DIR');
let mediaRootExists = false;
if (userMediaRoot) {
  try {
    mediaRootExists = (await stat(userMediaRoot)).isDirectory();
  } catch {
    mediaRootExists = false;
  }
}
if (!userMediaRoot || !mediaRootExists) {
  console.log(
    userMediaRoot
      ? `[media] MEDIA_DIR 不存在（${userMediaRoot}），hero/相册产物已入库，仅处理封面`
      : '[media] 未设置 MEDIA_DIR，hero/相册产物已入库，仅处理封面',
  );
  timer.step('封面处理');
  await processCovers();
  timer.finish('media');
  process.exit(0);
}

const mediaRoot = userMediaRoot;

/** 源目录里可处理的相册照片总数（目录缺失按 0 计） */
async function countAlbumPhotos(dir: string): Promise<number> {
  let count = 0;
  try {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) count += (await listImages(path.join(dir, entry.name))).length;
    }
  } catch {
    // 目录不存在按 0 计
  }
  return count;
}

/** 已入库配置里的 hero.slides 数与相册照片总数 */
async function countExisting(): Promise<{ slides: number; photos: number }> {
  const slides = await readFile(sitePath, 'utf8')
    .then((text) => (JSON.parse(text) as SiteConfig).hero?.slides?.length ?? 0)
    .catch(() => 0);
  const photos = await readFile(albumsPath, 'utf8')
    .then((text) => {
      const parsed = JSON.parse(text) as { albums?: AlbumConfig[] };
      return (parsed.albums ?? []).reduce(
        (n, album) => n + (Array.isArray(album.photos) ? album.photos.length : 0),
        0,
      );
    })
    .catch(() => 0);
  return { slides, photos };
}

timer.step('防清空校验');
// 防清空保护：MEDIA_DIR 存在但 hero/ 或 photos/ 缺失/为空（多为指错了目录）时继续执行，
// 会清空已入库的 public/media 产物、site.json 的 hero.slides 和 albums.json 的照片列表。
// 只要会清空已有数据就中止，避免误删后又被 make deploy 提交。
{
  const sourceHeroCount = (await listImages(path.join(mediaRoot, 'hero'))).length;
  const sourcePhotoCount = await countAlbumPhotos(path.join(mediaRoot, 'photos'));
  const existing = await countExisting();
  if (
    (sourceHeroCount === 0 && existing.slides > 0) ||
    (sourcePhotoCount === 0 && existing.photos > 0)
  ) {
    console.error(
      `[media] 中止：MEDIA_DIR（${mediaRoot}）下的 hero/ 或 photos/ 缺失或为空，` +
        `继续执行会清空已入库的照片产物和手填配置（hero.slides ${existing.slides} 张、相册照片 ${existing.photos} 张）。\n` +
        '请确认 MEDIA_DIR 指向正确的照片源目录后重试。',
    );
    process.exit(1);
  }
}

// Hero backgrounds -> 2800px + 1600px WebP, content-hash named
const heroCandidates: HeroCandidate[] = [];
const heroSkipped: string[] = [];
timer.step('hero 处理');
const heroNames = await listImages(path.join(mediaRoot, 'hero'));
const heroStartedAt = progressStart('media', 'hero', heroNames.length);
let heroDone = 0;
// hero 原图分辨率很大（如 7680×4320），并发数比相册更小以控制解码内存
await runPool(
  heroNames,
  async (name) => {
    const key = `hero/${name}`;
    const src = path.join(mediaRoot, key);
    // 先读宽高判横竖再编码：竖图/方图不会进 hero 轮播，不必为它生成 WebP
    const meta = await sharp(src, { failOn: 'none' }).metadata();
    const swap = (meta.orientation ?? 1) >= 5;
    const width = swap ? (meta.height ?? 0) : (meta.width ?? 0);
    const height = swap ? (meta.width ?? 0) : (meta.height ?? 0);
    const date = exifDate(meta.exif);
    if (!(width > height)) {
      heroSkipped.push(key);
      progressItem('media', 'hero', name, ++heroDone, heroNames.length);
      return;
    }
    heroCandidates.push({ image: key, date });

    const bytes = await readFile(src);
    const loadInput = inputLoader(src, bytes);
    const hashPrefix = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    const base = `${path.parse(name).name}-${hashPrefix}`;
    const largeOut = path.join(outRoot, 'hero', `${base}-2800.webp`);
    const smallOut = path.join(outRoot, 'hero', `${base}-1600.webp`);
    const placeholderOut = path.join(outRoot, 'hero', `${base}-lqip.webp`);
    const largeMeta = await ensureOutput(largeOut, loadInput, (input) =>
      sharp(input, { failOn: 'none' })
        .rotate()
        .resize({ width: 2800, withoutEnlargement: true })
        .webp({ quality: 85 }),
    );
    const smallMeta = await ensureOutput(smallOut, loadInput, (input) =>
      sharp(input, { failOn: 'none' })
        .rotate()
        .resize({ width: 1600, withoutEnlargement: true })
        .webp({ quality: 82 }),
    );
    await ensureOutput(placeholderOut, loadInput, (input) =>
      sharp(input, { failOn: 'none' })
        .rotate()
        .resize({ width: 32 })
        .blur(1.2)
        .webp({ quality: 40 }),
    );
    manifest.hero[key] = {
      src: `media/hero/${base}-2800.webp`,
      srcSmall: `media/hero/${base}-1600.webp`,
      placeholder: `media/hero/${base}-lqip.webp`,
      width: largeMeta.width,
      height: largeMeta.height,
      smallWidth: smallMeta.width,
      smallHeight: smallMeta.height,
      ...(date ? { date } : {}),
    };
    progressItem('media', 'hero', name, ++heroDone, heroNames.length);
  },
  Math.min(WORKERS, 4),
);
progressDone('media', 'hero', heroNames.length, '张', heroStartedAt, outputBytes.get('hero'));

// 源目录非空也可能全被方向检查过滤。必须在清理旧产物和写入清单之前中止。
if (heroNames.length > 0 && heroCandidates.length === 0) {
  console.error('[media] 中止：hero 目录没有可用的横图，已保留原有产物和配置。');
  process.exit(1);
}

// Bilibili covers -> 640x360 16:9 WebP q80, content-hash named
timer.step('封面处理');
await processCovers();

// Album photos -> 600px thumb + 1800px large + 24px blurred placeholder, content-hash named
const photosDir = path.join(mediaRoot, 'photos');
let albumSlugs: string[] = [];
try {
  albumSlugs = (await readdir(photosDir, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
} catch {
  albumSlugs = [];
}

timer.step('相册照片处理');
for (const slug of albumSlugs) {
  manifest.photos[slug] = {};
  const dir = path.join('photos', slug);
  const names = await listImages(path.join(photosDir, slug));
  if (names.length === 0) continue;
  const startedAt = progressStart('media', dir, names.length);
  let done = 0;
  await runPool(names, async (name) => {
    const key = `${slug}/${name}`;
    const src = path.join(photosDir, key);
    const bytes = await readFile(src);
    const loadInput = inputLoader(src, bytes);
    const hashPrefix = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    const thumbOut = path.join(outRoot, 'photos', slug, `${hashPrefix}-thumb.webp`);
    const largeOut = path.join(outRoot, 'photos', slug, `${hashPrefix}-large.webp`);
    const placeholderOut = path.join(outRoot, 'photos', slug, `${hashPrefix}-lqip.webp`);
    const thumbMeta = await ensureOutput(thumbOut, loadInput, (input) =>
      sharp(input, { failOn: 'none' })
        .rotate()
        .resize({ width: 600, withoutEnlargement: true })
        .webp({ quality: 80 }),
    );
    const largeMeta = await ensureOutput(largeOut, loadInput, (input) =>
      sharp(input, { failOn: 'none' })
        .rotate()
        .resize({ width: 1800, withoutEnlargement: true })
        .webp({ quality: 75 }),
    );
    await ensureOutput(placeholderOut, loadInput, (input) =>
      sharp(input, { failOn: 'none' })
        .rotate()
        .resize({ width: 24 })
        .blur(1.2)
        .webp({ quality: 40 }),
    );
    // 拍摄日期取自源图 EXIF（HEIC 也能直接读到 metadata，无需解码）
    const exif = await sharp(src, { failOn: 'none' }).metadata();
    const date = exifDate(exif.exif);
    manifest.photos[slug][name] = {
      thumb: `media/photos/${slug}/${hashPrefix}-thumb.webp`,
      large: `media/photos/${slug}/${hashPrefix}-large.webp`,
      placeholder: `media/photos/${slug}/${hashPrefix}-lqip.webp`,
      width: largeMeta.width,
      height: largeMeta.height,
      thumbWidth: thumbMeta.width,
      thumbHeight: thumbMeta.height,
      aspect: largeMeta.width / largeMeta.height,
      ...(date ? { date } : {}),
    };
    progressItem('media', dir, name, ++done, names.length);
  });
  progressDone('media', dir, names.length, '张', startedAt, outputBytes.get(dir));
}

timer.step('清理陈旧产物');
// 有源目录：清掉 hero/photos 中不在本次生成集合里的陈旧产物
// （covers 由仓库内文件生成，始终保留）
let staleCount = 0;
for (const full of await walk(outRoot)) {
  const rel = path.relative(outRoot, full);
  if (rel.startsWith('covers')) continue;
  if (!generated.has(rel)) {
    await rm(full, { force: true });
    staleCount++;
  }
}
if (staleCount > 0) console.log(`[media] 清理陈旧产物：删除 ${staleCount} 个文件`);
timer.step('写入 manifest');
// 并发完成后按文件名排序再落盘，避免 completion 顺序导致 manifest / albums.json 无意义抖动
const byKey = <T>(obj: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
const sortedManifest: Manifest = {
  hero: byKey(manifest.hero),
  covers: byKey(manifest.covers),
  photos: byKey(
    Object.fromEntries(
      Object.entries(manifest.photos).map(([slug, photos]) => [slug, byKey(photos)]),
    ),
  ),
};
await writeFile(manifestPath, `${JSON.stringify(sortedManifest, null, 2)}\n`);
timer.step('同步 hero.slides');
await syncHeroSlides(heroCandidates, heroSkipped);
timer.step('同步 albums.json');
await syncAlbums();
console.log(
  `[media] hero=${Object.keys(manifest.hero).length} covers=${Object.keys(manifest.covers).length} albums=${albumSlugs.length} (source: ${mediaRoot})`,
);
const totalBytes = [...outputBytes.values()].reduce((sum, bytes) => sum + bytes, 0);
const sizeParts = [...outputBytes.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([dir, bytes]) => `${dir} ${formatSize(bytes)}`);
console.log(`[media] 产物体积：总计 ${formatSize(totalBytes)}（${sizeParts.join('、')}）`);
timer.finish('media');
