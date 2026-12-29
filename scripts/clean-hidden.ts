import { constants, type Stats } from 'node:fs';
import { lstat, open, readdir, realpath, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { formatSize } from './progress.ts';

type Kind = 'AppleDouble' | '.DS_Store';
interface Candidate {
  file: string;
  kind: Kind;
  orphan: boolean;
  stat: Stats;
}

/** 只读文件头和描述符。普通 ._* 文件、截断文件和未知格式一律保留。 */
async function isAppleDouble(file: string): Promise<boolean> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const { size } = await handle.stat();
    const header = Buffer.alloc(26);
    if ((await handle.read(header, 0, header.length, 0)).bytesRead !== header.length) return false;
    if (header.readUInt32BE(0) !== 0x00051607 || header.readUInt32BE(4) !== 0x00020000)
      return false;
    const count = header.readUInt16BE(24);
    const end = header.length + count * 12;
    if (!count || end > size) return false;
    const entries = Buffer.alloc(count * 12);
    if (
      (await handle.read(entries, 0, entries.length, header.length)).bytesRead !== entries.length
    ) {
      return false;
    }
    let known = false;
    for (let pos = 0; pos < entries.length; pos += 12) {
      const id = entries.readUInt32BE(pos);
      const offset = entries.readUInt32BE(pos + 4);
      const length = entries.readUInt32BE(pos + 8);
      // AppleDouble 不包含原文件的数据叉，仅接受含有资源叉或 Finder 信息的描述符表。
      if (id === 1 || offset < end || offset + length > size) return false;
      if (id === 2 || id === 9) known = true;
    }
    return known;
  } finally {
    await handle.close();
  }
}

function contains(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

async function roots() {
  const dirs: string[] = [];
  const protectedDirs = [await realpath(process.cwd()), await realpath(homedir())];
  for (const key of ['MEDIA_DIR', 'AUDIO_DIR']) {
    const input = process.env[key];
    if (!input) continue;
    const path = resolve(input);
    const stat = await lstat(path);
    if (!stat.isDirectory()) throw new Error(`${key} 必须是普通目录，不能是符号链接`);
    const dir = await realpath(path);
    if (stat.dev !== (await lstat(dirname(dir))).dev) {
      throw new Error(`${key} 不能指向整个挂载卷`);
    }
    if (protectedDirs.some((p) => contains(dir, p)))
      throw new Error(`${key} 不能指向项目、主目录或其上级`);
    if (dirs.some((other) => contains(dir, other) || contains(other, dir))) {
      throw new Error('MEDIA_DIR 和 AUDIO_DIR 不能重叠');
    }
    dirs.push(dir);
  }
  if (!dirs.length) throw new Error('请指定 MEDIA_DIR 或 AUDIO_DIR');
  return dirs;
}

async function scan(dir: string, candidates: Candidate[]): Promise<number> {
  const parent = await lstat(dir);
  if (!parent.isDirectory()) throw new Error(`素材目录已变化：${dir}`);
  const entries = await readdir(dir, { withFileTypes: true });
  const names = new Set(entries.map((entry) => entry.name));
  let skipped = 0;
  for (const entry of entries) {
    const name = entry.name;
    const file = join(dir, name);
    if (entry.isDirectory() && !name.startsWith('.')) {
      if ((await lstat(file)).dev === parent.dev) skipped += await scan(file, candidates);
      continue;
    }
    if (!entry.isFile() || !name.startsWith('.')) continue;
    if (name !== '.DS_Store' && !(name.startsWith('._') && name.length > 2)) {
      skipped++;
      continue;
    }
    const stat = await lstat(file);
    if (!stat.isFile()) continue;
    if (name === '.DS_Store') candidates.push({ file, stat, kind: '.DS_Store', orphan: false });
    else if (await isAppleDouble(file)) {
      candidates.push({ file, stat, kind: 'AppleDouble', orphan: !names.has(name.slice(2)) });
    } else skipped++;
  }
  return skipped;
}

function report(label: string, candidates: Candidate[], skipped: number) {
  const apple = candidates.filter((entry) => entry.kind === 'AppleDouble').length;
  const orphans = candidates.filter((entry) => entry.orphan).length;
  const bytes = candidates.reduce((sum, { stat }) => sum + stat.size, 0);
  const disk = candidates.reduce((sum, { stat }) => sum + stat.blocks * 512, 0);
  console.log(
    `[hidden] ${label}：AppleDouble ${apple}（孤立 ${orphans}），.DS_Store ${candidates.length - apple}，` +
      `候选 ${candidates.length} 个，文件大小 ${formatSize(bytes)}，磁盘占用 ${formatSize(disk)}，保留其他点文件 ${skipped} 个`,
  );
}

async function removeCandidate({ file, stat, kind }: Candidate) {
  // 在扫描之后又发生替换或目录改指时停止，绝不递归删除。
  const now = await lstat(file);
  if (
    !now.isFile() ||
    now.dev !== stat.dev ||
    now.ino !== stat.ino ||
    now.size !== stat.size ||
    now.mtimeMs !== stat.mtimeMs ||
    (await realpath(dirname(file))) !== dirname(file) ||
    (kind === 'AppleDouble' && !(await isAppleDouble(file)))
  ) {
    throw new Error(`候选文件或目录已变化，已中止：${file}`);
  }
  await unlink(file);
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0];
  if (args.length > 1 || (args.length && mode !== '--list' && mode !== '--apply')) {
    throw new Error('用法：bun scripts/clean-hidden.ts [--list | --apply]');
  }
  const all: Candidate[] = [];
  let skipped = 0;
  for (const dir of await roots()) {
    const candidates: Candidate[] = [];
    const other = await scan(dir, candidates);
    // 先清理 ._.DS_Store，避免移除 .DS_Store 时系统连带清理它的伴随文件。
    candidates.sort((a, b) =>
      a.kind === b.kind ? a.file.localeCompare(b.file) : a.kind === 'AppleDouble' ? -1 : 1,
    );
    report(dir, candidates, other);
    if (mode === '--list') {
      for (const entry of candidates) {
        console.log(`  ${relative(dir, entry.file)}${entry.orphan ? '（孤立）' : ''}`);
      }
    }
    all.push(...candidates);
    skipped += other;
  }
  report('合计', all, skipped);
  if (mode === '--list') {
    console.log(
      '[hidden] 仅预览。删除会丢失扩展属性、资源叉或 Finder 设置。确认后运行 make clean-hidden APPLY=1',
    );
  }
  if (mode !== '--apply') return;
  let deleted = 0;
  try {
    for (const entry of all) {
      await removeCandidate(entry);
      deleted++;
    }
  } finally {
    console.log(`[hidden] 已删除 ${deleted} 个文件`);
  }
}

main().catch((error) => {
  console.error('[hidden]', error.message);
  process.exitCode = 1;
});
