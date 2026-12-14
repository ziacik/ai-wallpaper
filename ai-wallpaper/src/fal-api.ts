import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

export const VIDEO_MODEL_DEFAULT = 'fal-ai/ltx-2.3/image-to-video/fast';

export function animationPrompt(extra: string[] = []): string {
  return [
    'Animate this artwork subtly as a seamless desktop wallpaper loop. Fixed camera, preserve composition, original art style, colors and all subjects. Gentle cyclical movement of existing elements and light, return to the exact starting pose and composition. No cuts, zoom, new objects, or text. Silent.',
    ...extra.map(text => 'Additional animation direction: ' + text)
  ].join(' ');
}

export function videoInput(image: string, extra: string[] = []) {
  return {
    image_url: image, end_image_url: image, prompt: animationPrompt(extra),
    duration: 10, resolution: '1080p', aspect_ratio: 'auto', fps: 25,
    generate_audio: false
  };
}

function queueUrl(value: string): string {
  const url = new URL(value);
  if (url.origin !== 'https://queue.fal.run') throw new Error('Unexpected fal queue URL');
  return url.href;
}

async function request<T>(url: string, key: string, body?: unknown): Promise<T> {
  const response = await fetch(queueUrl(url), {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Key ' + key, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(60_000)
  });
  if (!response.ok) throw new Error('fal API HTTP ' + response.status);
  return await response.json() as T;
}

export async function generateVideo(imagePath: string, videoPath: string, extra: string[]): Promise<string> {
  const key = process.env.FAL_KEY;
  if (!key) throw new Error('FAL_KEY is missing');
  const model = process.env.FAL_VIDEO_MODEL || VIDEO_MODEL_DEFAULT;
  if (!/^[\w-]+(?:\/[\w.-]+)+$/.test(model)) throw new Error('Invalid FAL_VIDEO_MODEL');
  const data = 'data:image/jpeg;base64,' + (await readFile(imagePath)).toString('base64');
  const job = await request<{ request_id: string; status_url: string; response_url: string }>(
    'https://queue.fal.run/' + model, key, videoInput(data, extra));
  console.log('fal request: ' + job.request_id);
  try {
    const deadline = Date.now() + 30 * 60_000;
    let previous = '';
    for (;;) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for video');
      const status = await request<{ status: string }>(job.status_url, key);
      if (status.status !== previous) console.log('fal: ' + status.status);
      previous = status.status;
      if (status.status === 'COMPLETED') break;
      if (!['IN_QUEUE', 'IN_PROGRESS'].includes(status.status)) throw new Error('Unexpected queue status');
      await sleep(3000);
    }
    const result = await request<{ video?: { url?: string } }>(job.response_url, key);
    const url = result.video?.url;
    if (!url || new URL(url).protocol !== 'https:') throw new Error('Missing video URL');
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error('Video download HTTP ' + response.status);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length) throw new Error('Empty video');
    const temp = videoPath + '.tmp';
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, videoPath);
    } finally {
      await unlink(temp).catch(() => undefined);
    }
    return model;
  } catch (error) {
    throw new Error('fal request ' + job.request_id + ': ' + String(error));
  }
}
