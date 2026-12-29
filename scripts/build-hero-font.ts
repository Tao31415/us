/**
 * 按站点大标题的实际用字生成精确子集字体：
 * 从 lxgw-wenkai-lite-webfont npm 包中找出覆盖所用字符的子集，合并后只保留用到的字，
 * 输出单个 woff2 到 public/fonts/ 并生成 src/styles/hero-font.css。
 *
 * 默认自动收集所有使用 --font-hero 的大字：hero 标题 + 相册详情标题。
 * 用法：bun scripts/build-hero-font.ts [--if-needed] [额外文字]
 *
 * 需要本机有 python3 + fontTools + brotli（pip install fonttools brotli）。
 * 字体产物提交入库，CI 不执行本脚本。
 */
import { execFile } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PKG = process.env.LXGW_PKG_DIR ?? '/tmp/lxgw_pkg/package';
const OUT_DIR = path.resolve('public/fonts');
const OUT_CSS = path.resolve('src/styles/hero-font.css');
const OUT_FILE = 'lxgwwenkai-bold-title.woff2';
const FAMILY = 'LXGW WenKai Lite';
const WEIGHT = 700;
const PYTHON = process.env.PYTHON ?? 'python3';

/** 解压子集 woff2 → 合并 → 只保留 text 中的字 → 输出单个 woff2 */
const SUBSET_PY = `
import os, sys
from fontTools.ttLib import TTFont
from fontTools.merge import Merger
from fontTools import subset

out = sys.argv[1]
inputs = sys.argv[2:]
text = os.environ["SUBSET_TEXT"]
base = os.path.splitext(out)[0]

ttfs = []
for i, src in enumerate(inputs):
    font = TTFont(src)
    font.flavor = None
    dst = f"{base}-{i}.ttf"
    font.save(dst)
    ttfs.append(dst)

merged = Merger().merge(ttfs)
options = subset.Options()
options.flavor = "woff2"
subsetter = subset.Subsetter(options=options)
subsetter.populate(text=text)
subsetter.subset(merged)
merged.flavor = "woff2"
merged.save(out)
`;

async function collectText(extra: string[]): Promise<string> {
  const [site, albums] = await Promise.all([
    readFile(path.resolve('src/data/site.json'), 'utf8').then(JSON.parse),
    readFile(path.resolve('src/data/albums.json'), 'utf8').then(JSON.parse),
  ]);
  const parts = [
    site.hero?.title ?? '',
    ...(site.hero?.titleLines ?? []),
    ...(albums.albums ?? []).map((album: { title?: string }) => album.title ?? ''),
    ...extra,
  ];
  return [...new Set(parts.join(''))].join('');
}

/** 与产物测试共用覆盖标记。先检查已入库文件，命中时无需字体源包或 Python。 */
async function coversTitles(text: string): Promise<boolean> {
  const font = Bun.file(path.join(OUT_DIR, OUT_FILE));
  const css = Bun.file(OUT_CSS);
  if (!(await font.exists()) || !(await css.exists())) return false;
  if ((await font.slice(0, 4).text()) !== 'wOF2') return false;
  const styles = await css.text();
  const covered = styles.match(/覆盖: (.*?) \*\//)?.[1];
  if (!covered || !styles.includes(`/us/fonts/${OUT_FILE}`)) return false;
  // 手动追加的字继续保留。调整顺序、重复用字和换行都不需要重新生成。
  return [...text].every((char) => /\s/.test(char) || covered.includes(char));
}

interface PickedSubset {
  label: string;
  file: string;
  range: string;
  covers: string;
}

function parseUnicodeRange(range: string): Set<number> {
  const codepoints = new Set<number>();
  for (const part of range.split(',')) {
    const m = part.trim().match(/^U\+([0-9a-f]+)(?:-([0-9a-f]+))?$/i);
    if (!m) continue;
    const lo = Number.parseInt(m[1], 16);
    const hi = m[2] ? Number.parseInt(m[2], 16) : lo;
    for (let cp = lo; cp <= hi; cp++) codepoints.add(cp);
  }
  return codepoints;
}

async function pickSubsets(css: string, text: string): Promise<PickedSubset[]> {
  const blocks = [...css.matchAll(/\/\* (.*?) \*\/\s*@font-face \{(.*?)\}/gs)];
  const picked: PickedSubset[] = [];
  for (const [, label, body] of blocks) {
    const file = body.match(/url\('\.\/files\/(.*?)'\)/)?.[1];
    const range = body.match(/unicode-range: ([^}]+?)\s*$/m)?.[1];
    if (!file || !range) continue;
    const codepoints = parseUnicodeRange(range);
    const covers = [...text].filter((c) => {
      const cp = c.codePointAt(0);
      return cp !== undefined && codepoints.has(cp);
    });
    if (covers.length > 0) {
      picked.push({ label, file, range, covers: covers.join('') });
    }
  }
  return picked;
}

async function main() {
  const args = process.argv.slice(2);
  const ifNeeded = args[0] === '--if-needed';
  const text = await collectText(ifNeeded ? args.slice(1) : args);
  if (ifNeeded && (await coversTitles(text))) {
    console.log('[font] 现有字体已覆盖全部标题，跳过生成');
    return;
  }
  const source = path.join(PKG, 'lxgwwenkailite-bold.css');
  if (!(await Bun.file(source).exists())) {
    throw new Error(
      `[font] 未找到字体源文件 ${source}。请按 README 的标题字体说明解包字体或设置 LXGW_PKG_DIR，再重新运行命令。原字体与 CSS 未改动。`,
    );
  }
  const css = await readFile(source, 'utf8');
  const picked = await pickSubsets(css, text);
  if (picked.length === 0) {
    console.error(
      `[font] 没有匹配到任何字体子集（字体包 ${PKG} 的 CSS 格式或待覆盖文字为空？），已中止：public/fonts 与 hero-font.css 保持不变`,
    );
    process.exit(1);
  }

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'us-font-'));
  const outTmp = path.join(tmpDir, OUT_FILE);
  try {
    const inputs = picked.map((p) => path.join(PKG, 'files', p.file));
    await execFileAsync(PYTHON, ['-c', SUBSET_PY, outTmp, ...inputs], {
      env: { ...process.env, SUBSET_TEXT: text },
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(
      `[font] 字体子集化失败，需要本机 python3 及 fontTools/brotli（pip install fonttools brotli）。\n` +
        `原始输出与 hero-font.css 未改动。\n${detail}`,
    );
    await rm(tmpDir, { recursive: true, force: true });
    process.exit(1);
  }

  await mkdir(OUT_DIR, { recursive: true });
  await copyFile(outTmp, path.join(OUT_DIR, OUT_FILE));
  await rm(tmpDir, { recursive: true, force: true });

  // 清理旧的整包 unicode-range 子集，避免字体文件堆积
  for (const file of await readdir(OUT_DIR)) {
    if (file.startsWith('lxgwwenkailite-bold-subset-') && file.endsWith('.woff2')) {
      await unlink(path.join(OUT_DIR, file));
    }
  }

  const base = '/us/';
  const covered = [...new Set(picked.flatMap((p) => [...p.covers]))];
  const cssOut = `/* ${FAMILY} Bold — 按站点大标题实际用字精确子集，覆盖: ${covered.join('')} */
@font-face {
  font-family: '${FAMILY}';
  font-style: normal;
  font-weight: ${WEIGHT};
  font-display: swap;
  src: url('${base}fonts/${OUT_FILE}') format('woff2');
}
`;
  await mkdir(path.dirname(OUT_CSS), { recursive: true });
  await writeFile(OUT_CSS, cssOut, 'utf8');
  console.log(`字样子集 → public/fonts/${OUT_FILE}（覆盖 ${covered.length} 个字符）`);
  console.log('CSS → src/styles/hero-font.css');
  const uncovered = [...text].filter((c) => !/\s/.test(c) && !covered.includes(c));
  if (uncovered.length > 0) {
    console.warn(`[font] 这些字符不在任何字体子集中，会回退到宋体: ${uncovered.join('')}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
