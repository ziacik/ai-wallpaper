import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';
import * as os from 'node:os';
import { copyFile, mkdir } from 'node:fs/promises';

const run = promisify(execFile);
const live = { name: 'Gnome Live Wallpaper', uuid: 'gnome-wallpaper-engine@gjs.com',
  schema: 'org.gnome.shell.extensions.gnome-wallpaper-engine', key: 'current-wallpaper' };
const hanabi = { name: 'Hanabi', uuid: 'hanabi-extension@jeffshee.github.io',
  schema: 'io.github.jeffshee.hanabi-extension', key: 'video-path' };
type GnomeBackend = typeof live;
const unit = 'ai-wallpaper-video.service';

function desktop(env: NodeJS.ProcessEnv = process.env): string {
  return (env.XDG_CURRENT_DESKTOP || '').toLowerCase();
}

export function usesAmelie(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AMELIE_SESSION === '1' || env.XDG_SESSION_DESKTOP === 'amelie'
    || desktop(env).split(':').includes('amelie');
}

async function schemaArgs(backend: GnomeBackend): Promise<string[]> {
  const { stdout } = await run('gnome-extensions', ['info', backend.uuid], {
    env: { ...process.env, LC_ALL: 'C' }
  });
  const dir = /^\s*Path:\s*(.+)$/m.exec(stdout)?.[1]?.trim();
  const candidates = dir ? [['--schemadir', path.join(dir, 'schemas')], []] : [[]];
  for (const args of candidates) {
    try {
      await run('gsettings', [...args, 'get', backend.schema, backend.key]);
      return args;
    } catch { /* try system schema */ }
  }
  throw new Error(backend.name + ' schema missing');
}

async function gnomeBackend(): Promise<{ backend: GnomeBackend; args: string[] }> {
  const failures: string[] = [];
  for (const backend of [live, hanabi]) {
    try {
      const args = await schemaArgs(backend);
      if (backend === live) {
        await run('mpv', ['--version']);
        await run('ffmpeg', ['-version']);
      }
      return { backend, args };
    } catch (error) {
      failures.push(backend.name + ': ' + String(error));
    }
  }
  throw new Error('No usable GNOME video backend. ' + failures.join('; '));
}

export async function checkVideoBackend(): Promise<string> {
  if (desktop().includes('gnome')) {
    return (await gnomeBackend()).backend.name;
  } else if (desktop().includes('cosmic')) {
    await run('mpvpaper', ['--help']);
    await run('systemctl', ['--user', 'show-environment']);
    if (!process.env.WAYLAND_DISPLAY) throw new Error('Wayland session required');
    return 'mpvpaper';
  } else {
    throw new Error('Animated desktop application requires GNOME (Gnome Live Wallpaper or Hanabi) or COSMIC (mpvpaper). Use --no-apply to save the MP4.');
  }
}

export async function stopVideo(): Promise<void> {
  if (desktop().includes('gnome')) {
    const { stdout } = await run('gnome-extensions', ['list', '--enabled']);
    const enabled = stdout.split(/\r?\n/);
    for (const backend of [live, hanabi]) {
      if (enabled.includes(backend.uuid)) await run('gnome-extensions', ['disable', backend.uuid]);
    }
  } else if (desktop().includes('cosmic')) {
    const { stdout } = await run('systemctl', ['--user', 'list-units', '--all', '--plain', '--no-legend', unit]);
    if (stdout.trim()) await run('systemctl', ['--user', 'stop', unit]);
  }
}

export async function applyVideo(file: string, imageFile: string): Promise<void> {
  if (desktop().includes('gnome')) {
    const { backend, args } = await gnomeBackend();
    const set = (key: string, value: string) => run('gsettings', [...args, 'set', backend.schema, key, value]);
    if (backend === live) {
      // The extension expects a gallery filename, not an absolute path, and
      // uses the matching JPEG thumbnail as its static background.
      const dir = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'),
        'gnome-wallpaper-engine', 'backgrounds');
      await mkdir(dir, { recursive: true });
      const name = path.basename(file);
      await copyFile(file, path.join(dir, name));
      await copyFile(imageFile, path.join(dir, path.parse(name).name + '-thumb.jpg'));
      await set('autostart', 'true');
      await set('current-wallpaper', JSON.stringify(name));
    } else {
      await set('video-path', JSON.stringify(path.resolve(file)));
      await set('mute', 'true');
      await set('change-wallpaper', 'false');
      await set('pause-on-maximize-or-fullscreen', '2');
    }
    const { stdout } = await run('gnome-extensions', ['list', '--enabled']);
    const other = backend === live ? hanabi : live;
    if (stdout.split(/\r?\n/).includes(other.uuid)) {
      await run('gnome-extensions', ['disable', other.uuid]);
    }
    await run('gnome-extensions', ['enable', backend.uuid]);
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
