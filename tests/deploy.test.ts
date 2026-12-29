import { expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import { withWorkspace } from './workspace';

const script = resolve(import.meta.dir, '../scripts/deploy-photos.sh');

function withRepo(
  run: (
    git: (...args: string[]) => string,
    deploy: () => { code: number; log: string },
    root: string,
  ) => Promise<void>,
) {
  return withWorkspace(async (dir) => {
    const root = join(dir, 'site');
    const remote = join(dir, 'remote.git');
    // Only local Git transport is allowed. Never inherit the caller's index, remotes or hooks.
    function exec(cwd: string, cmd: string[]) {
      const result = Bun.spawnSync(cmd, {
        cwd,
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_ALLOW_PROTOCOL: 'file',
          GIT_TERMINAL_PROMPT: '0',
        },
      });
      if (result.exitCode === null) throw new Error('测试子进程被中断');
      return {
        code: result.exitCode,
        log: (result.stdout.toString() + result.stderr.toString()).trim(),
      };
    }
    function checked(cwd: string, ...args: string[]) {
      const { code, log } = exec(cwd, ['git', ...args]);
      if (code !== 0) throw new Error(log);
      return log;
    }
    checked(dir, 'init', '-q', '-b', 'main', root);
    checked(dir, 'init', '-q', '--bare', '-b', 'main', remote);
    const git = (...args: string[]) => checked(root, ...args);
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    git('remote', 'add', 'origin', remote);
    git('commit', '--allow-empty', '-qm', 'initial');
    await run(git, () => exec(root, ['sh', script, 'photos: fixture']), root);
  });
}

test('快速部署拒绝非 main 分支和混有代码的工作区，不产生提交', () =>
  withRepo(async (git, deploy, root) => {
    const initial = git('rev-parse', 'HEAD');
    await Bun.write(join(root, 'public/media/sample.webp'), 'fixture');
    git('checkout', '-qb', 'topic');
    expect(deploy().code).not.toBe(0);
    git('checkout', '-q', 'main');
    await Bun.write(join(root, 'src/scripts/app.ts'), '// fixture');
    expect(deploy().code).not.toBe(0);
    git('add', 'src/scripts/app.ts');
    const before = git('status', '--porcelain');
    expect(deploy().code).not.toBe(0);
    expect(git('rev-parse', 'HEAD')).toBe(initial);
    expect(git('status', '--porcelain')).toBe(before);
    expect(git('ls-remote', 'origin')).toBe('');
  }));

test('仅有媒体和清单时提交至临时本地仓库，重复部署无新提交', () =>
  withRepo(async (git, deploy, root) => {
    for (const path of [
      'public/audio/test.m4a',
      'public/media/hero/test.webp',
      'src/data/site.json',
      'src/data/audio-manifest.json',
    ]) {
      await Bun.write(join(root, path), '{}');
    }
    expect(deploy().code).toBe(0);
    const sha = git('rev-parse', 'HEAD');
    expect(git('log', '-1', '--format=%s')).toBe('photos: fixture');
    expect(git('rev-parse', 'origin/main')).toBe(sha);
    expect(git('status', '--porcelain')).toBe('');
    expect(deploy().code).toBe(0);
    expect(git('rev-parse', 'HEAD')).toBe(sha);
  }));
