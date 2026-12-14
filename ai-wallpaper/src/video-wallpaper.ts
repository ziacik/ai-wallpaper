import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';

const run = promisify(execFile);
const uuid = 'hanabi-extension@jeffshee.github.io';
const schema = 'io.github.jeffshee.hanabi-extension';
const unit = 'ai-wallpaper-video.service';

function desktop(): string {
  return (process.env.XDG_CURRENT_DESKTOP || '').toLowerCase();
}

async function hanabiArgs(): Promise<string[]> {
  const { stdout } = await run('gnome-extensions', ['info', uuid], {
    env: { ...process.env, LC_ALL: 'C' }
  });
  const dir = /^\s*Path:\s*(.+)$/m.exec(stdout)?.[1]?.trim();
  const candidates = dir ? [['--schemadir', path.join(dir, 'schemas')], []] : [[]];
  for (const args of candidates) {
    try {
      await run('gsettings', [...args, 'get', schema, 'video-path']);
      return args;
    } catch { /* try system schema */ }
  }
  throw new Error('Hanabi schema missing; install a compatible Hanabi extension');
}

export async function checkVideoBackend(): Promise<void> {
  if (desktop().includes('gnome')) {
    await hanabiArgs();
  } else if (desktop().includes('cosmic')) {
    await run('mpvpaper', ['--help']);
    await run('systemctl', ['--user', 'show-environment']);
    if (!process.env.WAYLAND_DISPLAY) throw new Error('Wayland session required');
  } else {
    throw new Error('Animated desktop application requires GNOME (Hanabi) or COSMIC (mpvpaper). Use --no-apply to save the MP4.');
  }
}

export async function stopVideo(): Promise<void> {
  if (desktop().includes('gnome')) {
    await run('gnome-extensions', ['disable', uuid]);
  } else if (desktop().includes('cosmic')) {
    const { stdout } = await run('systemctl', ['--user', 'show', '-p', 'LoadState', '--value', unit]);
    if (stdout.trim() !== 'not-found') await run('systemctl', ['--user', 'stop', unit]);
  }
}

export async function applyVideo(file: string): Promise<void> {
  if (desktop().includes('gnome')) {
    const args = await hanabiArgs();
    await run('gsettings', [...args, 'set', schema, 'video-path', JSON.stringify(path.resolve(file))]);
    await run('gsettings', [...args, 'set', schema, 'mute', 'true']);
    await run('gsettings', [...args, 'set', schema, 'change-wallpaper', 'false']);
    await run('gsettings', [...args, 'set', schema, 'pause-on-maximize-or-fullscreen', '2']);
    await run('gnome-extensions', ['enable', uuid]);
  } else if (desktop().includes('cosmic')) {
    await checkVideoBackend();
    await stopVideo();
    const env = ['WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR'].flatMap(name =>
      process.env[name] ? ['--setenv=' + name + '=' + process.env[name]] : []);
    await run('systemd-run', ['--user', '--collect', '--unit=' + unit, '--property=Type=exec',
      ...env, 'mpvpaper', '-p', '-o', 'no-audio loop-file=inf hwdec=auto', '*', path.resolve(file)]);
  } else {
    await checkVideoBackend();
  }
}
