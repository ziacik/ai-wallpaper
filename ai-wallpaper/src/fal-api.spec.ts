import { animationPrompt, generateVideo, videoInput } from './fal-api.js';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

describe('fal video generation', () => {
  it('uses the same start and end frame and disables audio', () => {
    expect(videoInput('image', ['slow color changes'])).toEqual({
      image_url: 'image', end_image_url: 'image',
      prompt: expect.stringContaining('slow color changes'),
      duration: 10, resolution: '1080p', aspect_ratio: 'auto', fps: 25,
      generate_audio: false
    });
    expect(animationPrompt()).toContain('Fixed camera');
  });

  it('submits once, reads the queue result and saves the video without authenticating the download', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'wallpaper-video-'));
    const image = path.join(dir, 'input.jpg');
    const video = path.join(dir, 'output.mp4');
    const previousKey = process.env.FAL_KEY;
    const previousModel = process.env.FAL_VIDEO_MODEL;
    process.env.FAL_KEY = 'test-key';
    delete process.env.FAL_VIDEO_MODEL;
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
      expect(await generateVideo(image, video, [])).toBe('fal-ai/ltx-2.3/image-to-video/fast');
      expect(await readFile(video, 'utf8')).toBe('test video');
      expect(fetchMock).toHaveBeenCalledTimes(4);
      const submission = fetchMock.mock.calls[0]?.[1];
      expect(submission?.method).toBe('POST');
      expect(JSON.parse(String(submission?.body)).image_url).toBe('data:image/jpeg;base64,dGVzdCBpbWFnZQ==');
      expect(fetchMock.mock.calls[3]?.[1]?.headers).toBeUndefined();
    } finally {
      fetchMock.mockRestore();
      if (previousKey === undefined) delete process.env.FAL_KEY;
      else process.env.FAL_KEY = previousKey;
      if (previousModel === undefined) delete process.env.FAL_VIDEO_MODEL;
      else process.env.FAL_VIDEO_MODEL = previousModel;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
