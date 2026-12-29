import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp, { type Sharp } from 'sharp';
import { isCalendarDate } from '../src/lib/calendar.ts';
import { type AlbumMetadata, mergeAlbumMetadata, readAlbumMetadata } from './album-metadata.ts';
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

interface PhotoEntry {
  thumb: string;
  /** 适合手机单列的中等尺寸，旧清单可能没有 */
  medium?: string;
  large: string;
  placeholder: string;
  width: number;
  height: number;
  thumbWidth: number;
  thumbHeight: number;
  mediumWidth?: number;
  mediumHeight?: number;
  aspect: number;
  /** EXIF 拍摄日期 YYYY-MM-DD（日历按这个分组） */
  date?: string;
}

interface Manifest {
  hero: Record<string, HeroEntry>;
  photos: Record<string, Record<string, PhotoEntry>>;
}

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--preview')) {
  throw new Error('用法：bun scripts/optimize-images.ts [--preview]');
}
const preview = args[0] === '--preview';
const root = process.cwd();
// hero / 相册原图源目录：仓库外（MEDIA_DIR，不进 git）。缺失时视为「CI 场景」，
// 直接沿用已入库的 public/media 产物与清单。
const userMediaRoot = process.env.MEDIA_DIR ? path.resolve(process.env.MEDIA_DIR) : null;
const outRoot = path.join(root, 'public/media');
const manifestPath = path.join(root, 'src/data/media-manifest.json');
const albumsPath = path.join(root, 'src/data/albums.json');
const sitePath = path.join(root, 'src/data/site.json');
const HEIC_EXTS = new Set(['.heic', '.heif']);
const EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff', ...HEIC_EXTS]);

const manifest: Manifest = { hero: {}, photos: {} };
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
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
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

interface AlbumConfig extends AlbumMetadata {
  slug: string;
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

/** 防清空检查、预览和实际处理共用同一份文件列表。 */
async function scanAlbums(photosDir: string): Promise<Map<string, string[]>> {
  const files = new Map<string, string[]>();
  let slugs: string[];
  try {
    slugs = (await readdir(photosDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    return files;
  }
  for (const slug of slugs) files.set(slug, await listImages(path.join(photosDir, slug)));
  return files;
}

async function readAlbums(): Promise<{ existing: AlbumConfig[]; prevText: string }> {
  try {
    const prevText = await readFile(albumsPath, 'utf8');
    const parsed = JSON.parse(prevText) as { albums?: AlbumConfig[] };
    if (!Array.isArray(parsed?.albums)) throw new Error('[albums] albums.json 缺少 albums 数组');
    const existing = parsed.albums.map((album) => ({
      ...album,
      photos: Array.isArray(album.photos) ? album.photos : [],
    }));
    return { existing, prevText };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    return { existing: [], prevText: '' };
  }
}

/** 只计划相册、照片与文案变更。横图封面要等图片处理后才能决定。 */
async function planAlbums(
  photosDir: string,
  source: Map<string, string[]>,
  existing: AlbumConfig[],
) {
  const previous = new Map(existing.map((album) => [album.slug, album]));
  const kept = existing.filter(({ slug }) => source.get(slug)?.length);
  const removed = existing.filter(({ slug }) => !source.get(slug)?.length);
  const added = [...source].filter(([slug, files]) => files.length && !previous.has(slug));
  const ordered = [...kept.map(({ slug }) => slug), ...added.map(([slug]) => slug)];
  const albums: AlbumConfig[] = [];
  const details: string[] = [];
  let addedPhotos = 0;
  let removedPhotos = 0;
  let titlesChanged = false;
  for (const album of removed) {
    removedPhotos += album.photos.length;
    titlesChanged ||= Boolean(album.title);
    details.push(`移除 ${album.slug}（照片 -${album.photos.length}）`);
  }
  for (const slug of ordered) {
    const files = source.get(slug) ?? [];
    const prev = previous.get(slug);
    const fields = await readAlbumMetadata(photosDir, slug);
    const base = prev ?? {
      slug,
      no: '',
      date: '',
      tags: [],
      title: '',
      description: '',
      cover: '',
    };
    const { album, changed } = mergeAlbumMetadata(base, fields);
    titlesChanged ||= changed.includes('title');
    const oldPhotos = new Map(prev?.photos.map((photo) => [photo.file, photo]));
    let inserted = 0;
    const photos = files.map((file) => {
      const kept = oldPhotos.get(file);
      if (!kept) inserted++;
      oldPhotos.delete(file);
      return kept ?? { file };
    });
    addedPhotos += inserted;
    removedPhotos += oldPhotos.size;
    if (inserted || oldPhotos.size || changed.length) {
      const metadata = changed.length ? `，文案 ${changed.join('、')}` : '';
      details.push(
        `${prev ? '更新' : '新增'} ${slug}（照片 +${inserted} -${oldPhotos.size}${metadata}）`,
      );
    }
    albums.push({ ...album, photos });
  }
  const summary = `相册 +${added.length} -${removed.length}，照片 +${addedPhotos} -${removedPhotos}`;
  return { albums, details, summary, titlesChanged };
}

function reportAlbums(plan: Awaited<ReturnType<typeof planAlbums>>, previewOnly: boolean) {
  console.log(
    `[albums] ${previewOnly ? '只读预览' : '同步 src/data/albums.json'}：${plan.summary}`,
  );
  if (previewOnly) {
    for (const detail of plan.details) console.log(`  ${detail}`);
    console.log('[albums] 仅比较相册目录、照片文件名和文案，不检查图片内容及封面，不写入文件。');
  }
  if (plan.titlesChanged) {
    console.log(
      '[albums] 相册标题有变化，make dev 会自动检查字体，单独同步后可运行 bun run build:font。',
    );
  }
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

// 无照片源时不改写清单、站点和相册配置。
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
  if (preview) throw new Error('[albums] 请设置有效的 MEDIA_DIR 后再预览');
  console.log(
    userMediaRoot
      ? `[media] MEDIA_DIR 不存在（${userMediaRoot}），hero/相册产物已入库，跳过照片处理`
      : '[media] 未设置 MEDIA_DIR，hero/相册产物已入库，跳过照片处理',
  );
  timer.finish('media');
  process.exit(0);
}

const mediaRoot = userMediaRoot;

timer.step('防清空校验');
const photosDir = path.join(mediaRoot, 'photos');
const albumFiles = await scanAlbums(photosDir);
const heroNames = await listImages(path.join(mediaRoot, 'hero'));
const { existing, prevText } = await readAlbums();
const sourcePhotoCount = [...albumFiles.values()].reduce((n, files) => n + files.length, 0);
const existingPhotos = existing.reduce((n, album) => n + album.photos.length, 0);
const existingSlides = await readFile(sitePath, 'utf8')
  .then((text) => (JSON.parse(text) as SiteConfig).hero?.slides?.length ?? 0)
  .catch((err) => {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    return 0;
  });
if ((!heroNames.length && existingSlides > 0) || (!sourcePhotoCount && existingPhotos > 0)) {
  console.error(
    `[media] 中止：MEDIA_DIR（${mediaRoot}）下的 hero/ 或 photos/ 缺失或为空，` +
      `继续执行会清空已入库的照片产物和手填配置（hero.slides ${existingSlides} 张、相册照片 ${existingPhotos} 张）。\n` +
      '请确认 MEDIA_DIR 指向正确的照片源目录后重试。',
  );
  process.exit(1);
}

const plan = await planAlbums(photosDir, albumFiles, existing);
if (preview) {
  reportAlbums(plan, true);
  process.exit(0);
}

// Hero backgrounds -> 2800px + 1600px WebP, content-hash named
const heroCandidates: HeroCandidate[] = [];
const heroSkipped: string[] = [];
timer.step('hero 处理');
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

// Album photos -> 600px thumb + 960px medium + 1800px large + 24px blurred placeholder,
// content-hash named. The medium file is encoded from the external original, never from large.
timer.step('相册照片处理');
for (const [slug, names] of albumFiles) {
  manifest.photos[slug] = {};
  const dir = path.join('photos', slug);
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
    const mediumOut = path.join(outRoot, 'photos', slug, `${hashPrefix}-medium.webp`);
    const largeOut = path.join(outRoot, 'photos', slug, `${hashPrefix}-large.webp`);
    const placeholderOut = path.join(outRoot, 'photos', slug, `${hashPrefix}-lqip.webp`);
    const thumbMeta = await ensureOutput(thumbOut, loadInput, (input) =>
      sharp(input, { failOn: 'none' })
        .rotate()
        .resize({ width: 600, withoutEnlargement: true })
        .webp({ quality: 80 }),
    );
    const mediumMeta = await ensureOutput(mediumOut, loadInput, (input) =>
      sharp(input, { failOn: 'none' })
        .rotate()
        .resize({ width: 960, withoutEnlargement: true })
        .webp({ quality: 78 }),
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
      medium: `media/photos/${slug}/${hashPrefix}-medium.webp`,
      large: `media/photos/${slug}/${hashPrefix}-large.webp`,
      placeholder: `media/photos/${slug}/${hashPrefix}-lqip.webp`,
      width: largeMeta.width,
      height: largeMeta.height,
      thumbWidth: thumbMeta.width,
      thumbHeight: thumbMeta.height,
      mediumWidth: mediumMeta.width,
      mediumHeight: mediumMeta.height,
      aspect: largeMeta.width / largeMeta.height,
      ...(date ? { date } : {}),
    };
    progressItem('media', dir, name, ++done, names.length);
  });
  progressDone('media', dir, names.length, '张', startedAt, outputBytes.get(dir));
}

// 生成图片可能耗时较长，不用旧快照覆盖这段时间手动修改的相册文案。
if ((await readAlbums()).prevText !== prevText) {
  throw new Error('[albums] 同步期间 albums.json 已更改，已中止清理和配置写入，请重新预览');
}
timer.step('清理陈旧产物');
// 有源目录：清掉 hero/photos 中不在本次生成集合里的陈旧产物
let staleCount = 0;
for (const full of await walk(outRoot)) {
  const rel = path.relative(outRoot, full);
  if (!rel.startsWith(`hero${path.sep}`) && !rel.startsWith(`photos${path.sep}`)) continue;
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
for (const album of plan.albums) {
  album.cover = pickLandscapeCover(
    album.slug,
    album.photos.map(({ file }) => file),
    album.cover,
  );
}
const albumsText = `${JSON.stringify({ albums: plan.albums }, null, 2)}\n`;
if (albumsText !== prevText) await writeFile(albumsPath, albumsText);
reportAlbums(plan, false);
console.log(
  `[media] hero=${Object.keys(manifest.hero).length} albums=${plan.albums.length} (source: ${mediaRoot})`,
);
const totalBytes = [...outputBytes.values()].reduce((sum, bytes) => sum + bytes, 0);
const sizeParts = [...outputBytes.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([dir, bytes]) => `${dir} ${formatSize(bytes)}`);
console.log(`[media] 产物体积：总计 ${formatSize(totalBytes)}（${sizeParts.join('、')}）`);
timer.finish('media');
