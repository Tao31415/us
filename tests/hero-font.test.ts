import { expect, test } from 'bun:test';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { runScript, withWorkspace } from './workspace';

const font = 'public/fonts/lxgwwenkai-bold-title.woff2';
const css = 'src/styles/hero-font.css';

test('开发启动在同步之后检查字体，构建不依赖字体工具', async () => {
  const { scripts } = await Bun.file(join(import.meta.dir, '../package.json')).json();
  expect(scripts.dev.split(' && ')).toEqual([
    'bun run prepare:media',
    'bun run build:font --if-needed',
    'astro dev',
  ]);
  expect(scripts.build).not.toContain('build:font');
  expect(scripts['prepare:media']).not.toContain('build:font');
});

test('复用已覆盖的字体，无需字体源包，缺字或产物缺失会重试生成且保留旧文件', () =>
  withWorkspace(async (dir) => {
    const env = { LXGW_PKG_DIR: join(dir, 'missing'), PYTHON: join(dir, 'no-python') };
    const run = (...args: string[]) => runScript(dir, 'build-hero-font.ts', args, env);
    const check = () => run('--if-needed');
    const albums = join(dir, 'src/data/albums.json');
    const site = join(dir, 'src/data/site.json');
    await Bun.write(site, JSON.stringify({ hero: { title: '海', titleLines: [' 海', '风'] } }));
    await Bun.write(
      albums,
      JSON.stringify({ albums: [{ title: '日落', description: '未收录的描述' }] }),
    );
    await mkdir(join(dir, 'src/styles'), { recursive: true });
    const oldCSS =
      '/* 覆盖: 日风海落外 */\n@font-face {src:url("/us/fonts/lxgwwenkai-bold-title.woff2")}';
    const oldFont = 'wOF2test';
    const output = join(dir, font);
    const styles = join(dir, css);
    await Bun.write(styles, oldCSS);
    await Bun.write(output, oldFont);
    const times = async () =>
      Promise.all([output, styles].map(async (p) => (await stat(p)).mtimeMs));
    const before = await times();
    expect(check().code).toBe(0);
    expect(check().output).toContain('跳过生成');
    expect(await times()).toEqual(before);
    expect(run().code).not.toBe(0);
    expect(run('额外文字').code).not.toBe(0);
    await Bun.write(albums, JSON.stringify({ albums: [{ title: '日落山间' }] }));
    const missing = check();
    expect(missing.code).not.toBe(0);
    expect(missing.output).toContain('LXGW_PKG_DIR');
    expect(await Bun.file(styles).text()).toBe(oldCSS);
    expect(await Bun.file(output).text()).toBe(oldFont);
    await Bun.write(albums, JSON.stringify({ albums: [] }));
    await Bun.write(site, JSON.stringify({ hero: { title: '海', titleLines: ['山'] } }));
    expect(check().code).not.toBe(0);
    await Bun.write(site, JSON.stringify({ hero: { title: '海' } }));
    await Bun.write(output, 'broken');
    expect(check().code).not.toBe(0);
    await unlink(output);
    expect(check().code).not.toBe(0);
    await Bun.write(output, oldFont);
    await unlink(styles);
    expect(check().code).not.toBe(0);
  }));
