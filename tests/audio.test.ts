import { expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { runScript, withWorkspace } from './workspace';

test('音频源目录为空时中止，保留已发布的音频与歌单', () =>
  withWorkspace(async (dir) => {
    const audioDir = join(dir, 'input');
    await mkdir(audioDir);
    const track = join(dir, 'public/audio/demo.m4a');
    const list = join(dir, 'src/data/audio-manifest.json');
    const original = JSON.stringify({ tracks: [{ id: 'demo', src: 'audio/demo.m4a' }] });
    const sidecar = join(audioDir, '._hidden.mp3');
    await Bun.write(sidecar, 'not audio');
    await Bun.write(track, 'previous audio');
    await Bun.write(list, original);
    const result = runScript(dir, 'optimize-audio.ts', ['._hidden.mp3'], { AUDIO_DIR: audioDir });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain('未匹配到任何曲目');
    expect(await Bun.file(list).text()).toBe(original);
    expect(await Bun.file(track).text()).toBe('previous audio');
    expect(await Bun.file(sidecar).text()).toBe('not audio');
  }));

test.skipIf(!Bun.which('ffmpeg') || !Bun.which('ffprobe'))(
  '合成音频按歌单顺序去重、转为 AAC 并清理过期产物',
  () =>
    withWorkspace(async (dir) => {
      const audioDir = join(dir, 'input');
      await mkdir(audioDir);
      const input = join(audioDir, 'Artist - Signal.wav');
      const generated = Bun.spawnSync([
        'ffmpeg',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        input,
      ]);
      expect(generated.exitCode).toBe(0);
      const original = await Bun.file(input).bytes();
      await Bun.write(join(audioDir, 'Alpha.wav'), original);
      const stale = join(dir, 'public/audio/obsolete.m4a');
      await Bun.write(stale, 'stale');
      const track = 'Artist - Signal.wav';
      const result = runScript(dir, 'optimize-audio.ts', [track, 'Alpha.wav', track], {
        AUDIO_DIR: audioDir,
      });
      expect(result.code).toBe(0);
      const list = await Bun.file(join(dir, 'src/data/audio-manifest.json')).json();
      expect(list.bitrate).toBe('64k');
      expect(list.tracks.map((t: { id: string }) => t.id)).toEqual(['artist-signal', 'alpha']);
      expect(list.tracks[0]).toMatchObject({
        artist: 'Artist',
        title: 'Signal',
        duration: 1,
        src: 'audio/artist-signal.m4a',
      });
      const output = join(dir, 'public/audio/artist-signal.m4a');
      const probe = Bun.spawnSync([
        'ffprobe',
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=codec_name,sample_rate,channels',
        '-of',
        'json',
        output,
      ]);
      expect(probe.exitCode).toBe(0);
      expect(JSON.parse(probe.stdout.toString()).streams[0]).toMatchObject({
        codec_name: 'aac',
        sample_rate: '44100',
        channels: 2,
      });
      expect(await Bun.file(input).bytes()).toEqual(original);
      expect(await Bun.file(stale).exists()).toBe(false);
    }),
  20000,
);
