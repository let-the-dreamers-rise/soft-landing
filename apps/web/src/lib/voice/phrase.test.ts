import { describe, expect, it, vi } from 'vitest';
import { createLlmPhraser } from './phrase';
import type { SpeechLine } from './types';

const risk: SpeechLine = {
  kind: 'reply',
  topic: 'ask_risk',
  facts: ['Your health factor is 1.04, and liquidation starts at 1.'],
  text: 'Your health factor is 1.04, and liquidation starts at 1.',
};

function replies(body: unknown) {
  return vi.fn(async () => Response.json(body)) as unknown as typeof fetch;
}

describe('createLlmPhraser (Req 10.7, 11.10)', () => {
  it('speaks an LLM phrasing that keeps the numbers', async () => {
    const text = 'Right now your health factor is 1.04, and liquidation starts at 1.';
    const phrase = createLlmPhraser({ fetchImpl: replies({ text, source: 'llm' }) });
    expect(await phrase(risk)).toEqual({ text, source: 'llm' });
  });

  it('re-checks numbers in the browser and falls back to the template', async () => {
    const phrase = createLlmPhraser({ fetchImpl: replies({ text: 'Your health factor is 1.2.', source: 'llm' }) });
    expect(await phrase(risk)).toEqual({ text: risk.text, source: 'template' });
  });

  it('never sends timing-critical lines or read-backs to the LLM', async () => {
    const fetchImpl = replies({ text: 'x', source: 'llm' });
    const phrase = createLlmPhraser({ fetchImpl });
    const bids: SpeechLine = { kind: 'reply', topic: 'ask_bids', facts: ['3 sealed bids have landed.'], text: '3 sealed bids have landed.' };
    const readback: SpeechLine = { kind: 'readback', text: 'Land it and accept the rescue. Say confirm to proceed.' };
    expect(await phrase(bids)).toEqual({ text: bids.text, source: 'template' });
    expect(await phrase(readback)).toEqual({ text: readback.text, source: 'template' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
