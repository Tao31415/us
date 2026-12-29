import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const scripts = resolve(import.meta.dir, '../scripts');

// Process real CLI inputs in a private working directory. Never inherit either source path.
export async function withWorkspace(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'us-test-'));
  try {
    await mkdir(join(dir, 'src/data'), { recursive: true });
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function runScript(
  dir: string,
  name: string,
  args: string[] = [],
  env: Record<string, string> = {},
) {
  const settings = { ...process.env };
  delete settings.AUDIO_BITRATE;
  const result = Bun.spawnSync([process.execPath, join(scripts, name), ...args], {
    cwd: dir,
    env: { ...settings, MEDIA_DIR: '', AUDIO_DIR: '', ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: result.exitCode, output: result.stdout.toString() + result.stderr.toString() };
}
