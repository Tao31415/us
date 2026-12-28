import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { StepTimer } from './progress.ts';

// 规则：hero 照片必须是横图（宽 > 高），竖图/方图在 hero 全屏裁切会非常严重。
// 数值直接取自图片宽高（EXIF 方向 5-8 需要交换宽高，再判断）。

interface HeroSlide {
  image?: string;
}

interface SiteConfig {
  hero?: {
    slides?: HeroSlide[];
  };
}

interface ImageMeta {
  width?: number;
  height?: number;
  orientation?: number;
}

const root = process.cwd();
const sitePath = path.join(root, 'src/data/site.json');
// hero 原图源目录：仓库外 MEDIA_DIR（Makefile 默认 /Users/mac/Pictures/us/media）
const mediaRoot = process.env.MEDIA_DIR
  ? path.resolve(process.env.MEDIA_DIR)
  : path.join(root, 'src/media');

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error;
}

const timer = new StepTimer();
timer.step('读取站点配置');
const site: SiteConfig = JSON.parse(await readFile(sitePath, 'utf8'));
const slides = site.hero?.slides ?? [];

if (slides.length === 0) {
  console.error('[hero-check] ✗ src/data/site.json 中没有配置 hero.slides');
  process.exit(1);
}

// 源目录不存在（CI / 换机器）时无法读原图宽高，跳过检查——
// 此时 hero 产物与清单已入库，页面用的是生成后的 WebP
let sourceExists = true;
try {
  await stat(path.join(mediaRoot, 'hero'));
} catch {
  sourceExists = false;
}
if (!sourceExists) {
  console.log(`[hero-check] 源目录不存在（${mediaRoot}），跳过横图检查（产物已入库）`);
  process.exit(0);
}

timer.step('检查横图');
console.log(`[hero-check] 检查 ${slides.length} 张 hero 照片（要求横图：宽 > 高）`);

const failures: string[] = [];

for (const [index, slide] of slides.entries()) {
  const rel = String(slide.image ?? '');
  const file = path.join(mediaRoot, rel);
  const label = `${String(index + 1).padStart(2, '0')} ${rel}`;

  try {
    const meta: ImageMeta = await sharp(file, { failOn: 'none' }).metadata();
    if (!meta.width || !meta.height) {
      throw new Error('无法读取图片尺寸');
    }

    // EXIF orientation 5-8 表示显示时需要旋转 90°，有效宽高需交换
    const swap = (meta.orientation ?? 1) >= 5;
    const width = swap ? meta.height : meta.width;
    const height = swap ? meta.width : meta.height;
    const landscape = width > height;

    console.log(
      `  ${landscape ? '✓' : '✗'} ${label}  ${width}×${height}${landscape ? '' : '  (不是横图)'}`,
    );

    if (!landscape) {
      failures.push(`${rel} (${width}×${height}，${width === height ? '方图' : '竖图'})`);
    }
  } catch (err) {
    const msg = isErrnoException(err) ? err.message : String(err);
    const missing = isErrnoException(err) && err.code === 'ENOENT';
    console.error(`  ✗ ${label}  ${missing ? '文件不存在' : msg}`);
    failures.push(`${rel} (${missing ? '文件不存在' : msg})`);
  }
}

if (failures.length > 0) {
  console.error(
    `\n[hero-check] ✗ ${failures.length} 张 hero 照片不符合要求：hero 照片必须为横图（宽 > 高）。`,
  );
  for (const item of failures) console.error(`  - ${item}`);
  console.error(
    '请替换为横图，或移走源目录中的该文件（只从 site.json 的 hero.slides 删除会在下次 make media 被补回）。',
  );
  process.exit(1);
}

console.log(`[hero-check] ✓ ${slides.length} 张 hero 照片全部为横图。`);
timer.finish('hero-check');
