import { expect, test } from 'bun:test';
import { lstat, mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { runScript, withWorkspace } from './workspace';

// AppleDouble v2，文件头、一个描述符和 32 字节的 Finder 信息。
function appleDouble() {
  const bytes = Buffer.alloc(70);
  bytes.writeUInt32BE(0x00051607);
  bytes.writeUInt32BE(0x00020000, 4);
  bytes.writeUInt16BE(1, 24);
  bytes.writeUInt32BE(9, 26);
  bytes.writeUInt32BE(38, 30);
  bytes.writeUInt32BE(32, 34);
  return bytes;
}

test('只读统计与清单区分孤立文件，只删除两个源目录内经校验的伴随文件和 .DS_Store', () =>
  withWorkspace(async (dir) => {
    const media = join(dir, 'my media');
    const audio = join(dir, 'audio');
    const env = { MEDIA_DIR: media, AUDIO_DIR: audio };
    const album = join(media, 'photos/demo');
    const run = (...args: string[]) => runScript(dir, 'clean-hidden.ts', args, env);
    const candidates = [
      join(album, '._photo.jpg'),
      join(album, '._index.json'),
      join(media, '._photos'),
      join(audio, '._missing.mp3'),
      join(media, '.DS_Store'),
      join(media, '._.DS_Store'),
    ];
    const preserved = [
      join(album, 'photo.jpg'),
      join(album, 'index.json'),
      join(audio, 'sound.mp3'),
      join(album, '._user.txt'),
      join(media, '.env'),
      join(media, '.DS_Store.bak'),
      join(media, '.private/.DS_Store'),
      join(dir, 'unrelated/.DS_Store'),
    ];
    for (const path of preserved) await Bun.write(path, 'keep');
    for (const path of candidates) await Bun.write(path, appleDouble());
    const bad = appleDouble();
    bad.writeUInt32BE(9999, 30);
    await Bun.write(join(album, '._bad.jpg'), bad);
    const dataFork = appleDouble();
    dataFork.writeUInt32BE(1, 26);
    await Bun.write(join(album, '._data'), dataFork);
    await Bun.write(join(album, '._truncated'), appleDouble().subarray(0, 8));
    await symlink(join(dir, 'unrelated'), join(media, 'outside'));
    await symlink(candidates[0], join(audio, '._link'));
    const stats = run();
    expect(stats.code).toBe(0);
    expect(stats.output).toContain('AppleDouble 5（孤立 1），.DS_Store 1');
    expect(stats.output).toContain('磁盘占用');
    expect(stats.output).not.toContain('._photo.jpg');
    const preview = run('--list');
    expect(preview.code).toBe(0);
    expect(preview.output).toContain('预览');
    expect(preview.output).toContain('photos/demo/._photo.jpg');
    expect(preview.output.indexOf('  ._.DS_Store')).toBeLessThan(
      preview.output.indexOf('  .DS_Store'),
    );
    expect(preview.output).not.toContain('._user.txt');
    for (const path of candidates) expect(await Bun.file(path).bytes()).toEqual(appleDouble());
    const apply = run('--apply');
    expect(apply.code).toBe(0);
    expect(apply.output).toContain('已删除 6');
    for (const path of candidates) expect(await Bun.file(path).exists()).toBe(false);
    for (const path of preserved) expect(await Bun.file(path).text()).toBe('keep');
    expect((await lstat(join(audio, '._link'))).isSymbolicLink()).toBe(true);
    expect(await Bun.file(join(album, '._bad.jpg')).bytes()).toEqual(bad);
    expect(await Bun.file(join(album, '._data')).bytes()).toEqual(dataFork);
    expect(Bun.file(join(album, '._truncated')).size).toBe(8);
    expect(run('--apply').output).toContain('已删除 0');
  }));

test('拒绝无效参数、符号链接根目录、重叠目录和不完整的目录配置，先检查完再清理', () =>
  withWorkspace(async (dir) => {
    const media = join(dir, 'media');
    const nested = join(media, 'more');
    const link = join(dir, 'link');
    await mkdir(nested, { recursive: true });
    await symlink(nested, link);
    const file = join(media, '.DS_Store');
    await Bun.write(file, 'keep');
    const env = { MEDIA_DIR: media };
    for (const bad of [link, nested, media, join(dir, 'not-found')]) {
      expect(
        runScript(dir, 'clean-hidden.ts', ['--apply'], { ...env, AUDIO_DIR: bad }).code,
      ).not.toBe(0);
    }
    expect(runScript(dir, 'clean-hidden.ts', ['--apply']).code).not.toBe(0);
    expect(runScript(dir, 'clean-hidden.ts', ['--apply', '--list'], env).code).not.toBe(0);
    expect(runScript(dir, 'clean-hidden.ts', ['--apply'], { MEDIA_DIR: dir }).code).not.toBe(0);
    expect(await Bun.file(file).text()).toBe('keep');
  }));

test('Make 清理只接受命令行显式 APPLY=1，可单独选择一个源目录', () =>
  withWorkspace(async (dir) => {
    const root = join(dir, 'media');
    const file = join(root, '.DS_Store');
    await Bun.write(file, 'sample');
    const make = (target: string, ...flags: string[]) =>
      Bun.spawnSync(['make', target, `MEDIA_DIR=${root}`, 'AUDIO_DIR=', ...flags], {
        cwd: join(import.meta.dir, '..'),
        env: { ...process.env, MEDIA_DIR: root, AUDIO_DIR: '', APPLY: '1' },
        stdout: 'pipe',
        stderr: 'pipe',
      });
    for (const args of [
      ['check-hidden', 'APPLY=1'],
      ['clean-hidden'],
      ['clean-hidden', 'APPLY=yes'],
    ]) {
      expect(make(args[0], ...args.slice(1)).exitCode).toBe(0);
      expect(await Bun.file(file).text()).toBe('sample');
    }
    expect(make('clean-hidden', 'APPLY=1').exitCode).toBe(0);
    expect(await Bun.file(file).exists()).toBe(false);
  }));
