import { buildPrompt, builtInPresets } from './presets.js';
import { inventConcept } from './openai-api.js';
import { lastIdeas, type HistoryEntry } from './storage.js';

const candidate = (idea: string, sharedChoices: string[] = [], sameScene = false) =>
  ({ idea, sharedChoices, sameScene });

const batch = (...candidates: ReturnType<typeof candidate>[]) => new Response(JSON.stringify({
  output: [{ content: [{ type: 'output_text', text: JSON.stringify({
    patterns: ['isolated figure beside a large object'], candidates
  }) }] }]
}));

describe('Concept selection with history', () => {
  const originalKey = process.env.OPENAI_API_KEY;
  beforeEach(() => { process.env.OPENAI_API_KEY = 'test-key'; });
  afterEach(() => {
    jest.restoreAllMocks();
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
  });

  test('keeps the referenced work authoritative from the first concept through the final prompt', async () => {
    const base = 'Girls of Matilda the Musical. Theatre scene. One strong visual idea.';
    const idea = 'The girls on the swings in silhouette';
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ output_text: idea }))
      .mockResolvedValueOnce(batch(candidate(idea), candidate('Second', [], true), candidate('Third', [], true)));
    for (const history of [[], ['A moon over a bare stage']]) {
      await expect(inventConcept(base, [], history)).resolves.toBe(idea);
    }
    const inputs = fetchMock.mock.calls.map(call => JSON.parse(String(call[1]?.body)).input);
    expect(inputs[1]).toContain('same requested moment');
    for (const input of [...inputs, buildPrompt(base, [], idea), buildPrompt(base, [])]) {
      expect(input).toContain(base);
      expect(input).toContain('recognizable detail');
      expect(input).toContain('If uncertain');
      expect(input).toContain('explicitly requests');
    }
  });

  test('carries the paper theatre style and user subject through concept and image prompts', async () => {
    const base = builtInPresets['paper-theatre'].prompt;
    const subject = 'Girls from Matilda the Musical';
    const idea = 'Swing ropes cast shadows shaped like lines of handwriting.';
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ output_text: idea }));
    await expect(inventConcept(base, [subject], [])).resolves.toBe(idea);
    const input = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).input;
    expect(base).not.toContain('Matilda');
    for (const prompt of [input, buildPrompt(base, [subject], idea), buildPrompt(base, [subject])]) {
      expect(prompt).toContain(subject);
      expect(prompt).toContain('one visual metaphor');
      expect(prompt).toContain('cut paper');
      expect(prompt).toContain('smooth, even matte colors');
      expect(prompt).not.toContain('grain');
      expect(prompt).toContain('purely graphic');
    }
  });

  test('uses the visual review even with completely different words and only returns the winning idea', async () => {
    const recent = ['A cyclist waits beside an enormous clock in a pool of amber light'];
    const winner = 'Cyclist racing across sunlit cliffs, watercolor in vivid blue';
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(batch(
      candidate('Rider pauses by towering sundial under golden beam', [], true),
      candidate('Sprinter crossing a tunnel', ['isolated warm spotlight']),
      candidate(winner)
    ));
    await expect(inventConcept('A cyclist in watercolor', ['vivid blue'], recent)).resolves.toBe(winner);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(request.input).toContain('A cyclist in watercolor');
    expect(request.input).toContain('vivid blue');
    expect(request.input).toContain(recent[0]);
    expect(request.text.format.type).toBe('json_schema');
  });

  test('breaks ties using optional details and ignores required style and palette', async () => {
    const base = 'Elegant semi-realistic digital illustration of a forest';
    const extra = ['crimson vermilion scarlet orange'];
    const recent = [base + ' ' + extra[0] + ' rolling hills distant pines winding river'];
    const winner = base + ' ' + extra[0] + ' sunlight through frost';
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(batch(
      candidate('Distant pines under stars behind rolling hills'),
      candidate('Winding river through steep rocky ravines'),
      candidate(winner)
    ));
    await expect(inventConcept(base, extra, recent)).resolves.toBe(winner);
  });

  test('rejects word-level copies even when the model missed them and retries with feedback', async () => {
    const old = 'Porcelain spirals rising over dark water';
    const fresh = 'Bold lines interlock on rough linen';
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(batch(candidate(old), candidate('Dark water beneath rising porcelain spirals'), candidate('Vortex over pond', [], true)))
      .mockResolvedValueOnce(batch(candidate(fresh), candidate(old), candidate(old)));
    await expect(inventConcept('Abstract', [], [old])).resolves.toBe(fresh);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).input).toContain('Vortex over pond');
  });

  test('never passes a broken review or exhausted batch through to the image prompt', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ output_text: '{"patterns":' })));
    await expect(inventConcept('Abstract', [], ['Earlier scene'])).rejects.toThrow('Concept generation');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test('runs without concepts do not crowd older ideas out of the last 30', () => {
    const history = Array.from({ length: 65 }, (_, i) => ({ idea: i % 2 ? undefined : String(i) } as HistoryEntry));
    expect(lastIdeas({ history })).toEqual(Array.from({ length: 30 }, (_, i) => String(6 + 2 * i)));
  });

  test('repeated phrases outweigh incidental words even when the visual review misses a motif', async () => {
    const recent = [
      'A towering bell reflects the cottage garden among plum shadows and chalk dust',
      'A greenhouse window reveals the cottage garden in amber light'
    ];
    const winner = 'Dancers scatter chalk dust across plum floorboards as shadows turn into birds';
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(batch(
      candidate('A painted mirror opens onto the cottage garden through layers of silver mist'),
      candidate('Sails billowing above the cottage garden form a crimson canopy'),
      candidate(winner)
    ));
    await expect(inventConcept('A musical', [], recent)).resolves.toBe(winner);
  });
});
