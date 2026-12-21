import { buildPrompt, builtInPresets } from './presets.js';
import { wordSimilarity } from './concepts.js';
import { inventConcept } from './openai-api.js';
import { estimateImageCost } from './storage.js';

describe('Wallpaper prompt and preset behavior', () => {
  test('ships the original abstract mode plus themed presets', () => {
    expect(builtInPresets['abstract-girl']).toBeDefined();
    expect(builtInPresets['minimal-abstract']).toBeDefined();
    expect(builtInPresets['anime-girl']).toBeDefined();
    expect(builtInPresets['anime-girl'].prompt).toContain('anime-style');
    expect(builtInPresets['anime-girl'].prompt).toContain('full-body');
    expect(builtInPresets['anime-girl'].prompt).toContain('MUST always wear');
    expect(builtInPresets['anime-girl'].prompt).toContain('No cowboy hats');
    expect(builtInPresets['anime-girl'].prompt).toContain('different cuts, fabrics, details and colors');
    for (const name of ['abstract-girl', 'anime-girl']) {
      const preset = builtInPresets[name];
      expect(preset.description).not.toMatch(/\b(?:woman|adult|small|tiny)\b/i);
      expect(preset.prompt).not.toMatch(/\b(?:woman|adult woman|small|tiny)\b/i);
      expect(preset.prompt).toContain('girl');
      expect(preset.prompt).toContain('full-body');
    }
    expect(Object.keys(builtInPresets)).toHaveLength(10);
  });

  test('--extra adds directions without replacing the preset', () => {
    const original = builtInPresets['abstract-girl'].prompt;
    const result = buildPrompt(original, ['electric orange and turquoise', 'girl on the right']);
    expect(result).toContain(original);
    expect(result).toContain('electric orange and turquoise');
    expect(result).toContain('girl on the right');
    expect(result).toContain('No text');
  });

  test('each creative concept is included in the actual image prompt', () => {
    const result = buildPrompt('Minimalist scene', [], 'A gallery of floating porcelain arcs');
    expect(result).toContain('A gallery of floating porcelain arcs');
  });

  test('creative concepts cannot override preset requirements or extra directions', () => {
    const prompt = buildPrompt('A girl in a dress', ['abstract background'], 'A concrete city with a uniform');
    expect(prompt).toContain('Additional user direction (required; takes precedence over optional preset choices): abstract background');
    expect(prompt).toContain('adapt or omit any details that conflict with the preset requirements or additional user direction');
    expect(prompt).toContain('A girl in a dress');
  });

  test('the concept API receives every extra direction as a constraint', async () => {
    const originalKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'test-key';
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ output_text: 'Floating ribbons of color' }), { status: 200 })
    );
    try {
      const base = builtInPresets['anime-girl'].prompt;
      const extra = ['abstract background', 'blonde'];
      await expect(inventConcept(base, extra, [])).resolves.toBe('Floating ribbons of color');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const request = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
      expect(request.input).toContain(base);
      expect(request.input).toContain('visible character traits');
      expect(request.input).toContain('Preserve any requested identity');
      expect(request.input).toContain('Additional user direction (required; takes precedence over optional preset choices): abstract background; blonde');
      expect(request.input).toContain('The concept must satisfy the preset requirements and all additional user directions.');
    } finally {
      fetchMock.mockRestore();
      if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = originalKey;
    }
  });

  test('similar concepts are identified without rejecting different ideas', () => {
    expect(wordSimilarity('Massive red porcelain rings in a gallery', 'Porcelain rings inside a massive red gallery')).toBeGreaterThan(0.5);
    expect(wordSimilarity('Blue glass waves', 'Floating orange paper cubes')).toBe(0);
  });

  test('cost estimates never invent missing token data', () => {
    expect(estimateImageCost(undefined)).toBeUndefined();
    expect(estimateImageCost({ output_tokens: 500 })).toBeUndefined();
    expect(estimateImageCost({
      output_tokens: 1000,
      input_tokens_details: { text_tokens: 100, image_tokens: 20 }
    })).toBeCloseTo(0.03066);
  });
});
