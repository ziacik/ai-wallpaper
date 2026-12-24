import { parseArgs } from './main.js';
import { animationPrompt, generateVideo, prepareVideo, videoInput, VIDEO_MODEL_DEFAULT, VIDEO_MODEL_LTX } from './fal-api.js';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

jest.mock('wallpaper', () => ({ setWallpaper: jest.fn() }));

describe('fal video generation', () => {
  it('resolves aliases and lets flags override environment defaults', () => {
    const env = jest.replaceProperty(process, 'env', { ...process.env, FAL_VIDEO_MODEL: 'veo', FAL_VIDEO_DURATION: '4' });
    try {
      expect(parseArgs(['--animated']).video?.preview.duration).toBe('4s');
      const video = parseArgs(['--video-model', 'ltx', '--animated', '--video-duration', '10']).video;
      expect(video?.model).toBe(VIDEO_MODEL_LTX);
      expect(video?.preview.duration).toBe(10);
      expect(parseArgs(['--animated', '--video-model', 'veo']).video?.model).toBe(VIDEO_MODEL_DEFAULT);
    } finally {
      env.restore();
    }
  });

  it('renders custom fal bodies without adding LTX fields', () => {
    const template = '{"frames":["$image","$image"],"text":"$prompt","seconds":"$duration","audio":false}';
    const video = parseArgs(['--animated', '--video-model', 'vendor/custom/v1.5', '--video-duration', '5',
      '--video-input', template, '--animation-extra', 'soft breeze']).video;
    expect(video?.model).toBe('vendor/custom/v1.5');
    expect(video?.input('data')).toEqual({
      frames: ['data', 'data'], text: expect.stringContaining('soft breeze'), seconds: 5, audio: false
    });
  });

  it('rejects invalid overrides before generation', () => {
    expect(() => parseArgs(['--video-model', 'ltx'])).toThrow('--animated');
    expect(() => parseArgs(['--animated', '--video-model', 'vendor/../test'])).toThrow('--video-model');
    expect(() => parseArgs(['--animated', '--video-model', 'ltx', '--video-duration', '4'])).toThrow('--video-duration');
    expect(() => parseArgs(['--animated', '--video-input', '{}'])).toThrow('$image');
    expect(() => parseArgs(['--animated', '--video-input', '{"image":"$image"}', '--video-duration', '4'])).toThrow('--video-duration');
  });

  it('uses the same start and end frame and disables audio', () => {
    expect(videoInput('image', ['slow color changes'])).toEqual({
      first_frame_url: 'image', last_frame_url: 'image',
      prompt: expect.stringContaining('slow color changes'),
      negative_prompt: expect.stringContaining('oversharpening'),
      duration: '6s', resolution: '1080p', aspect_ratio: 'auto',
      generate_audio: false
    });
    expect(animationPrompt()).toContain('Fixed camera');
  });

  it('preserves the source texture in every focus mode and keeps the negative prompt specific to Veo', () => {
    for (const focus of ['subject', 'ambient', 'auto', 'abstract'] as const) {
      expect(animationPrompt([], focus)).toContain('original edge softness');
    }
    const veo = videoInput('image', [], 'subject');
    expect(veo).toHaveProperty('negative_prompt', expect.stringContaining('artificial skin texture'));
    expect(veo).toHaveProperty('negative_prompt', expect.stringContaining('edge halos'));
    expect(videoInput('image', [], 'auto', VIDEO_MODEL_LTX)).not.toHaveProperty('negative_prompt');
  });

  it('uses the original LTX schema when selected', () => {
    expect(videoInput('image', [], 'auto', VIDEO_MODEL_LTX)).toEqual({
      image_url: 'image', end_image_url: 'image',
      prompt: expect.any(String),
      duration: 6, resolution: '1080p', aspect_ratio: 'auto', fps: 25,
      generate_audio: false
    });
  });

  it('validates model-specific video durations', () => {
    expect(videoInput('image', [], 'auto', VIDEO_MODEL_DEFAULT, 4).duration).toBe('4s');
    expect(videoInput('image', [], 'auto', VIDEO_MODEL_DEFAULT, 8).duration).toBe('8s');
    expect(videoInput('image', [], 'auto', VIDEO_MODEL_LTX, 10).duration).toBe(10);
    expect(() => videoInput('image', [], 'auto', VIDEO_MODEL_DEFAULT, 10)).toThrow('Invalid FAL_VIDEO_DURATION');
    expect(() => videoInput('image', [], 'auto', VIDEO_MODEL_LTX, 4)).toThrow('Invalid FAL_VIDEO_DURATION');
  });

  it('prioritizes actual subject movement by default without adding overlays', () => {
    const prompt = animationPrompt();
    expect(prompt).toContain('animate that subject first');
    expect(prompt).toContain('swaying hair and loose fabric');
    expect(prompt).toContain('If there is no distinct subject');
    expect(prompt).toContain('No new objects, floating blobs');
  });

  it('supports subject, ambient and abstract focus without forcing character motion in every image', () => {
    expect(animationPrompt([], 'subject')).toContain('Prioritize visible main subjects');
    const ambient = animationPrompt([], 'ambient');
    expect(ambient).toContain('Prioritize gentle environmental motion');
    expect(ambient).not.toContain('swaying hair and loose fabric');
    const abstract = animationPrompt([], 'abstract');
    expect(abstract).toContain('existing abstract shapes');
    expect(abstract).not.toContain('swaying hair and loose fabric');
    expect(videoInput('image', ['animate the ribbon'], 'subject').prompt)
      .toContain('takes priority over default motion choices): animate the ribbon');
  });

  it('submits once, reads the queue result and saves the video without authenticating the download', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'wallpaper-video-'));
    const image = path.join(dir, 'input.jpg');
    const video = path.join(dir, 'output.mp4');
    const previousKey = process.env.FAL_KEY;
    const previousModel = process.env.FAL_VIDEO_MODEL;
    const previousDuration = process.env.FAL_VIDEO_DURATION;
    process.env.FAL_KEY = 'test-key';
    delete process.env.FAL_VIDEO_MODEL;
    delete process.env.FAL_VIDEO_DURATION;
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({
        request_id: 'test', status_url: 'https://queue.fal.run/status',
        response_url: 'https://queue.fal.run/result'
      }))
      .mockResolvedValueOnce(Response.json({ status: 'COMPLETED' }))
      .mockResolvedValueOnce(Response.json({ video: { url: 'https://example.com/output.mp4' } }))
      .mockResolvedValueOnce(new Response('test video'));
    try {
      await writeFile(image, 'test image');
      expect(await generateVideo(image, video, prepareVideo(['move the ribbon'], 'subject'))).toBe(VIDEO_MODEL_DEFAULT);
      expect(await readFile(video, 'utf8')).toBe('test video');
      expect(fetchMock).toHaveBeenCalledTimes(4);
      const submission = fetchMock.mock.calls[0]?.[1];
      expect(submission?.method).toBe('POST');
      const payload = JSON.parse(String(submission?.body));
      expect(fetchMock.mock.calls[0]?.[0]).toBe('https://queue.fal.run/' + VIDEO_MODEL_DEFAULT);
      expect(payload.first_frame_url).toBe('data:image/jpeg;base64,dGVzdCBpbWFnZQ==');
      expect(payload.last_frame_url).toBe(payload.first_frame_url);
      expect(payload.duration).toBe('6s');
      expect(payload).not.toHaveProperty('fps');
      expect(payload.generate_audio).toBe(false);
      expect(payload.prompt).toContain('Prioritize visible main subjects');
      expect(payload.prompt).toContain('move the ribbon');
      expect(payload.prompt).toContain('original edge softness');
      expect(payload.negative_prompt).toContain('exaggerated microcontrast');
      expect(fetchMock.mock.calls[3]?.[1]?.headers).toBeUndefined();
    } finally {
      fetchMock.mockRestore();
      if (previousKey === undefined) delete process.env.FAL_KEY;
      else process.env.FAL_KEY = previousKey;
      if (previousModel === undefined) delete process.env.FAL_VIDEO_MODEL;
      else process.env.FAL_VIDEO_MODEL = previousModel;
      if (previousDuration === undefined) delete process.env.FAL_VIDEO_DURATION;
      else process.env.FAL_VIDEO_DURATION = previousDuration;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
