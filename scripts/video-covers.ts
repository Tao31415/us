import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import type { Video, VideoCover, VideoImage, VideoManifest } from '../src/lib/videos.ts';

export const manifestPath = 'src/data/video-manifest.json';
export const sourceDir = 'src/media/covers';
const sizes = {
  landscape: [480, 960, 1280],
  portrait: [320, 640],
  preview: 28,
  fit: 'fill' as const,
  quality: 80,
  blur: 1.2,
  previewQuality: 40,
};
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export async function readManifest({ allowMissing = false } = {}): Promise<VideoManifest> {
  const file = Bun.file(manifestPath);
  if (!(await file.exists())) {
    if (allowMissing) return { redirects: {}, covers: {} };
    throw Error('缺少视频清单，请执行 make videos');
  }
  return file.json();
}

async function replaceFile(file: string, bytes: Buffer | string) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}

export async function readSource(name: string) {
  const file = join(sourceDir, name);
  if (!(await lstat(file)).isFile()) throw Error('封面须为普通文件');
  return readFile(file);
}

async function coverPlan(bytes: Buffer) {
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(sizes))
    .update(bytes)
    .digest('hex')
    .slice(0, 20);
  const image = sharp(bytes).rotate();
  const { width, height } = (await image.metadata()).autoOrient;
  const widths = width > height ? sizes.landscape : sizes.portrait;
  const variants = [...new Set(widths.map((w) => Math.min(w, width)))];
  const path = (size: string | number) => `media/covers/${fingerprint}-${size}.webp`;
  // Avoid JPEG decoder rounding (e.g. 270×480 → 28×51) by deriving both axes from the original.
  const dimensions = (size: number) => {
    const w = Math.min(width, size);
    return { width: w, height: Math.max(1, Math.round((w * height) / width)) };
  };
  return { image, fingerprint, width, height, variants, path, dimensions };
}

export async function makeCover(
  video: Video,
  bytes: Buffer,
  pending: Map<string, Buffer>,
): Promise<VideoCover> {
  const plan = await coverPlan(bytes);
  const outputs = new Map<string, Buffer>();
  async function render(target: number, preview = false): Promise<VideoImage> {
    const src = plan.path(preview ? 'lqip' : target);
    const pipeline = plan.image
      .clone()
      .resize({ ...plan.dimensions(target), fit: sizes.fit, withoutEnlargement: true });
    if (preview) pipeline.blur(sizes.blur);
    const { data, info } = await pipeline
      .webp({ quality: preview ? sizes.previewQuality : sizes.quality })
      .toBuffer({ resolveWithObject: true });
    outputs.set(join('public', src), data);
    return { src, width: info.width, height: info.height, digest: digest(data) };
  }
  const variants = [];
  for (const target of plan.variants) variants.push(await render(target));
  const placeholder = await render(sizes.preview, true);
  for (const [file, data] of outputs) pending.set(file, data);
  return {
    url: video.url,
    source: video.source,
    fingerprint: plan.fingerprint,
    width: plan.width,
    height: plan.height,
    variants,
    placeholder,
  };
}

export async function checkCover(cover: VideoCover) {
  const plan = await coverPlan(await readSource(cover.source));
  const fail = () => {
    throw Error(`封面 ${cover.source} 损坏或已过期，请执行 make videos`);
  };
  if (
    cover.width !== plan.width ||
    cover.height !== plan.height ||
    plan.fingerprint !== cover.fingerprint ||
    cover.variants.length !== plan.variants.length
  )
    fail();
  async function verify(item: VideoImage, target: number, preview = false) {
    const src = plan.path(preview ? 'lqip' : target);
    if (item.src !== src || item.width !== target || item.height !== plan.dimensions(target).height)
      fail();
    const bytes = await readFile(join('public', src));
    if (digest(bytes) !== item.digest) fail();
    const { info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    if (
      info.width !== item.width ||
      info.height !== item.height ||
      (await sharp(bytes).metadata()).format !== 'webp'
    )
      fail();
  }
  for (const [i, target] of plan.variants.entries()) await verify(cover.variants[i], target);
  await verify(cover.placeholder, Math.min(sizes.preview, plan.width), true);
}

function managedPaths(manifest: VideoManifest) {
  const paths = new Set<string>();
  for (const cover of Object.values(manifest.covers)) {
    for (const { src } of [...cover.variants, cover.placeholder]) {
      if (
        /^media\/covers\/[a-f0-9]{20}-(?:lqip|\d+)\.webp$/.test(src) &&
        src.startsWith(`media/covers/${cover.fingerprint}-`)
      )
        paths.add(src);
    }
  }
  return paths;
}

export async function publish(
  previous: VideoManifest,
  next: VideoManifest,
  pending: Map<string, Buffer>,
) {
  const old = managedPaths(previous);
  const keep = managedPaths(next);
  // Do not publish partial results of a failed import or a discarded download.
  for (const [file, data] of pending) {
    if (!(await Bun.file(file).exists()) || !(await readFile(file)).equals(data))
      await replaceFile(file, data);
  }
  await replaceFile(manifestPath, `${JSON.stringify(next, null, 2)}\n`);
  for (const src of old) if (!keep.has(src)) await rm(join('public', src), { force: true });
}
