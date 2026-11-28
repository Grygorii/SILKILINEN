import { describe, expect, it } from 'vitest';
import aiVisibility from '../services/aiVisibility.js';

const { readOpenAISearch, isSiteUrl, PROMPTS } = aiVisibility;

describe('AI Search benchmark', () => {
  it('requires completed OpenAI web search and reads only citation annotations', () => {
    const url = 'https://www.silkilinen.com/product/silk-pillowcase-in-cream';
    const message = {
      type: 'message',
      content: [{ type: 'output_text', annotations: [
        { type: 'url_citation', title: 'Cream pillowcase', url },
        { type: 'other', url: 'https://other.example' },
      ] }],
    };
    expect(() => readOpenAISearch({ output: [message] })).toThrow('no completed web search');
    expect(() => readOpenAISearch({ output: [{ type: 'web_search_call', status: 'searching' }, message] })).toThrow();
    expect(readOpenAISearch({
      output_text: 'Silkilinen sells a cream pillowcase.',
      output: [{ type: 'web_search_call', status: 'completed' }, message],
    })).toEqual({
      text: 'Silkilinen sells a cream pillowcase.',
      sources: [{ title: 'Cream pillowcase', uri: url }],
    });
  });

  it('recognises citations to the storefront by hostname', () => {
    expect(isSiteUrl('https://www.silkilinen.com/product/silk-pillowcase-in-cream')).toBe(true);
    expect(isSiteUrl('https://silkilinen.com/shipping')).toBe(true);
    for (const url of [
      'https://silkilinen.com.other.example/',
      'https://other.example/silkilinen.com',
      'https://other.example/?domain=silkilinen.com',
      'https://silkilinen.com@other.example/',
      'javascript:alert(1)',
    ]) expect(isSiteUrl(url)).toBe(false);
  });

  it('includes unbranded Cream pillowcase questions in both main markets', () => {
    expect(PROMPTS.filter(([, prompt]) => /cream/i.test(prompt)).map(([country]) => country)).toEqual(['IE', 'GB']);
    expect(PROMPTS.every(([, prompt]) => !/silkilinen/i.test(prompt))).toBe(true);
  });
});
