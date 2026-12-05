import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LLM_TIMEOUT_MS, handleLlmRequest, resetRateLimit } from './handler';

const FACTS = ['3 sealed bids have landed.', 'Nobody, including me, can read them for 17 more seconds.'];

function post(body: unknown, ip = '203.0.113.7'): Request {
  return new Request('http://localhost/api/llm', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** Answers like the Groq chat completions API with `content`. */
function groqReturns(content: string) {
  return vi.fn(async () => Response.json({ choices: [{ message: { content } }] }));
}

describe('/api/llm', () => {
  beforeEach(() => {
    resetRateLimit();
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('GEMINI_API_KEY', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('returns the template when no key is set', async () => {
    const res = await handleLlmRequest(post({ intentType: 'ask_bids', facts: FACTS }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: FACTS.join(' '), source: 'template', reason: 'no_api_key' });
  });

  it('rejects unknown topics, bad facts and oversize bodies', async () => {
    expect((await handleLlmRequest(post({ intentType: 'add_collateral', facts: FACTS }))).status).toBe(400);
    expect((await handleLlmRequest(post({ intentType: 'ask_bids', facts: [] }))).status).toBe(400);
    expect((await handleLlmRequest(post({ intentType: 'ask_bids', facts: ['x'.repeat(400)] }))).status).toBe(400);
    expect((await handleLlmRequest(post({ intentType: 'ask_bids', facts: Array(9).fill('a') }))).status).toBe(400);
    expect((await handleLlmRequest(post('{not json'))).status).toBe(400);
    expect((await handleLlmRequest(post('x'.repeat(5000)))).status).toBe(413);
  });

  it('uses a phrasing that keeps the facts numbers', async () => {
    vi.stubEnv('GROQ_API_KEY', 'test-key');
    const fetchMock = groqReturns('Three sealed bids are in so far: 3 of them, and nobody, me included, can read them for 17 more seconds.');
    vi.stubGlobal('fetch', fetchMock);
    const res = await handleLlmRequest(post({ intentType: 'ask_bids', facts: FACTS }));
    const body = await res.json();
    // "Three" is a number word not in the facts, so this one falls back.
    expect(body.source).toBe('template');

    fetchMock.mockImplementation(async () =>
      Response.json({ choices: [{ message: { content: 'So far 3 sealed bids are in, and nobody, me included, can read them for 17 more seconds.' } }] }),
    );
    const ok = await (await handleLlmRequest(post({ intentType: 'ask_bids', facts: FACTS }))).json();
    expect(ok).toEqual({
      text: 'So far 3 sealed bids are in, and nobody, me included, can read them for 17 more seconds.',
      source: 'llm',
      provider: 'groq',
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-key');
  });

  it('rejects an LLM reply with invented numbers and speaks the template', async () => {
    vi.stubEnv('GROQ_API_KEY', 'test-key');
    vi.stubGlobal('fetch', groqReturns('3 bids are in and the best is about 2.5 percent, sealed for 17 seconds.'));
    const body = await (await handleLlmRequest(post({ intentType: 'ask_bids', facts: FACTS }))).json();
    expect(body).toEqual({ text: FACTS.join(' '), source: 'template', reason: 'invented_number' });
  });

  it('falls back after 4 seconds', async () => {
    vi.useFakeTimers();
    vi.stubEnv('GROQ_API_KEY', 'test-key');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          }),
      ),
    );
    const pending = handleLlmRequest(post({ intentType: 'ask_bids', facts: FACTS }));
    await vi.advanceTimersByTimeAsync(LLM_TIMEOUT_MS);
    const body = await (await pending).json();
    expect(body).toEqual({ text: FACTS.join(' '), source: 'template', reason: 'timeout' });
  });

  it('rate limits one client and still returns the template', async () => {
    let last: Response | null = null;
    for (let i = 0; i < 13; i++) last = await handleLlmRequest(post({ intentType: 'ask_bids', facts: FACTS }, '198.51.100.1'));
    expect(last?.status).toBe(429);
    expect((await last!.json()).source).toBe('template');
    expect((await handleLlmRequest(post({ intentType: 'ask_bids', facts: FACTS }, '198.51.100.2'))).status).toBe(200);
  });
});
