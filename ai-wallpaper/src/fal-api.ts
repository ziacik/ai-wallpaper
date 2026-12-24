import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

export const VIDEO_MODEL_DEFAULT = 'fal-ai/veo3.1/lite/first-last-frame-to-video';
export const VIDEO_MODEL_LTX = 'fal-ai/ltx-2.3/image-to-video/fast';
export const VIDEO_DURATION_DEFAULT = 6;

export const ANIMATION_FOCUSES = ['auto', 'subject', 'ambient', 'abstract'] as const;
export type AnimationFocus = typeof ANIMATION_FOCUSES[number];

const motionDirections: Record<AnimationFocus, string> = {
  auto: 'Choose motion based on what is actually visible in the source image. If a distinct character, creature or other main subject is present, animate that subject first and keep environmental motion secondary. If there is no distinct subject, animate the existing abstract forms, materials or environment instead.',
  subject: 'Prioritize visible main subjects and their natural movement. Make the subject clearly alive throughout the loop; environmental motion is secondary. If no distinct subject exists, animate the most prominent existing elements.',
  ambient: 'Prioritize gentle environmental motion in existing elements, such as foliage, reflections, clouds, water or shifting light. Keep any characters comparatively still, with only incidental natural motion.',
  abstract: 'Prioritize fluid, rhythmic movement of existing abstract shapes, patterns, textures and colors. Preserve their visual identity and composition; do not introduce a character or turn the scene into a different artwork.'
};

export function animationPrompt(extra: string[] = [], focus: AnimationFocus = 'auto'): string {
  return [
    'Animate this artwork as a seamless desktop wallpaper loop. Fixed camera, preserve composition, original art style, colors and all subjects.',
    'Match the original edge softness, local contrast and level of detail throughout the loop. Preserve smooth shading and existing texture on skin, fabric and other surfaces as they move.',
    motionDirections[focus],
    ...(focus === 'auto' || focus === 'subject' ? [
      'For visible people or characters, use coordinated natural motion of the subject itself: softly swaying hair and loose fabric, a ribbon or clothing responding to a gentle breeze, subtle breathing, occasional blinking or a small natural change of posture or gesture where appropriate. Select movements that suit the actual scene; do not add missing features. Keep faces, anatomy, clothing design and identity consistent.'
    ] : []),
    'Keep motion visibly present, elegant and cyclical, with smooth acceleration and a natural return to the exact starting pose and composition. Animate existing elements in place rather than covering static subjects with moving overlays.',
    'No new objects, floating blobs, duplicate shapes, petals or unrelated particles unless explicitly requested. No cuts, zoom, morphing or text. Silent.',
    ...extra.map(text => 'Additional animation direction (takes priority over default motion choices): ' + text)
  ].join(' ');
}

export function animationPrompts(extra: string[], focus: AnimationFocus, model: string) {
  const prompt = animationPrompt(extra, focus);
  if (model !== VIDEO_MODEL_DEFAULT) return { prompt };
  return {
    prompt,
    negative_prompt: 'oversharpening, exaggerated microcontrast, artificial skin texture, invented fine hairs, added grain, harsh edge halos, flickering surface detail'
  };
}

export function videoInput(
  image: string, extra: string[] = [], focus: AnimationFocus = 'auto',
  model: string = VIDEO_MODEL_DEFAULT, duration = VIDEO_DURATION_DEFAULT
) {
  const veo = model === VIDEO_MODEL_DEFAULT;
  const supportedDurations = veo ? [4, 6, 8] : [6, 8, 10, 12, 14, 16, 18, 20];
  if (!supportedDurations.includes(duration)) {
    throw new Error('Invalid FAL_VIDEO_DURATION or --video-duration for ' + model + ': expected ' + supportedDurations.join(', ') + ' seconds');
  }
  const common = {
    ...animationPrompts(extra, focus, model),
    resolution: '1080p', aspect_ratio: 'auto', generate_audio: false
  };
  if (veo) {
    return { ...common, first_frame_url: image, last_frame_url: image, duration: duration + 's' };
  }
  return { ...common, image_url: image, end_image_url: image, duration, fps: 25 };
}

export function videoModel(value = process.env.FAL_VIDEO_MODEL || 'veo'): string {
  if (value === 'veo') return VIDEO_MODEL_DEFAULT;
  if (value === 'ltx') return VIDEO_MODEL_LTX;
  if (!/^[\w-]+(?:\/[\w-][\w.-]*)+$/.test(value)) throw new Error('Invalid --video-model or FAL_VIDEO_MODEL: ' + value);
  return value;
}

export function prepareVideo(extra: string[], focus: AnimationFocus, name?: string, seconds?: string, template?: string) {
  const model = videoModel(name);
  const duration = Number(seconds ?? process.env.FAL_VIDEO_DURATION ?? VIDEO_DURATION_DEFAULT);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid --video-duration or FAL_VIDEO_DURATION');
  const prompt = animationPrompt(extra, focus);
  function input(image: string): Record<string, unknown> {
    if (template === undefined) return videoInput(image, extra, focus, model, duration);
    const fields = new Set<string>();
    const body: unknown = JSON.parse(template, (_, value) => {
      if (typeof value !== 'string') return value;
      fields.add(value);
      switch (value) {
        case '$image': return image;
        case '$prompt': return prompt;
        case '$duration': return duration;
        case '$durationString': return String(duration);
        case '$durationSeconds': return duration + 's';
        default: return value;
      }
    });
    if (!body || typeof body !== 'object' || Array.isArray(body) || !fields.has('$image')) {
      throw new Error('--video-input requires a JSON object containing "$image"');
    }
    if (seconds !== undefined && !['$duration', '$durationString', '$durationSeconds'].some(key => fields.has(key))) {
      throw new Error('--video-duration requires a duration placeholder in --video-input');
    }
    return body as Record<string, unknown>;
  }
  // Validate before paying for the source image, including on dry runs.
  const preview = input('<image>');
  return { model, input, preview };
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

export async function generateVideo(imagePath: string, videoPath: string, video: ReturnType<typeof prepareVideo>): Promise<string> {
  const key = process.env.FAL_KEY;
  if (!key) throw new Error('FAL_KEY is missing');
  const { model, input } = video;
  const data = 'data:image/jpeg;base64,' + (await readFile(imagePath)).toString('base64');
  const job = await request<{ request_id: string; status_url: string; response_url: string }>(
    'https://queue.fal.run/' + model, key, input(data));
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
