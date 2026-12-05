import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANTHROPIC_DEFAULT_MODEL,
  ANTHROPIC_URL,
  ANTHROPIC_VERSION,
  LLM_TIMEOUT_MS,
  createLlmHandler,
  handleLlmRequest,
  resetRateLimit,
} from './handler';

const FACTS = ['3 sealed bids have landed.', 'Nobody, including me, can read them for 17 more seconds.'];
const GOOD = 'So far 3 sealed bids are in, and nobody, me included, can read them for 17 more seconds.';

function post(body: unknown, ip = '203.0.113.7'): Request {
  return new Request('http://localhost/api/llm', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** Answers like the Anthropic Messages API. */
function claudeReturns(text: string, usage = { input_tokens: 210, output_tokens: 31 }) {
  return vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ id: 'msg_test', type: 'message', role: 'assistant', content: [{ type: 'text', text }], usage }),
  );
}

describe('/api/llm (Claude)', () => {
  beforeEach(() => {
    resetRateLimit();
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('ANTHROPIC_MODEL', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('returns the template without calling Claude when no key is set', async () => {
    const fetchImpl = claudeReturns(GOOD);
    const handle = createLlmHandler({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const res = await handle(post({ intentType: 'ask_bids', facts: FACTS }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      text: FACTS.join(' '),
      source: 'template',
      reason: 'no_api_key',
      usage: { input_tokens: 0, output_tokens: 0 },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects unknown topics, bad facts and oversize bodies', async () => {
    expect((await handleLlmRequest(post({ intentType: 'add_collateral', facts: FACTS }))).status).toBe(400);
    expect((await handleLlmRequest(post({ intentType: 'ask_bids', facts: [] }))).status).toBe(400);
    expect((await handleLlmRequest(post({ intentType: 'ask_bids', facts: ['x'.repeat(400)] }))).status).toBe(400);
    expect((await handleLlmRequest(post({ intentType: 'ask_bids', facts: Array(9).fill('a') }))).status).toBe(400);
    expect((await handleLlmRequest(post('{not json'))).status).toBe(400);
    expect((await handleLlmRequest(post('x'.repeat(5000)))).status).toBe(413);
  });

  it('calls the Messages API with the server key and returns the phrasing with token usage', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    const fetchImpl = claudeReturns(GOOD);
    const handle = createLlmHandler({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const body = await (await handle(post({ intentType: 'ask_bids', facts: FACTS }))).json();
    expect(body).toEqual({
      text: GOOD,
      source: 'llm',
      model: ANTHROPIC_DEFAULT_MODEL,
      usage: { input_tokens: 210, output_tokens: 31 },
    });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(ANTHROPIC_URL);
    const headers = init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('sk-ant-test');
    expect(headers['anthropic-version']).toBe(ANTHROPIC_VERSION);
    expect(headers['content-type']).toBe('application/json');
    const sent = JSON.parse(String(init.body));
    expect(sent.model).toBe(ANTHROPIC_DEFAULT_MODEL);
    expect(sent.max_tokens).toBeLessThanOrEqual(256);
    expect(typeof sent.system).toBe('string');
    expect(sent.messages).toHaveLength(1);
    expect(sent.messages[0].role).toBe('user');
    expect(sent.messages[0].content).toContain(FACTS[0]);
  });

  it('uses ANTHROPIC_MODEL when set', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    vi.stubEnv('ANTHROPIC_MODEL', 'claude-haiku-4-5');
    const fetchImpl = claudeReturns(GOOD);
    const handle = createLlmHandler({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const body = await (await handle(post({ intentType: 'ask_bids', facts: FACTS }))).json();
    expect(body.model).toBe('claude-haiku-4-5');
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body)).model).toBe('claude-haiku-4-5');
  });

  it('falls back to the template when the phrasing changes a number', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    const cases: [string, string][] = [
      ['3 bids are in and the best is about 2.5 percent, sealed for 17 seconds.', 'invented_number'],
      ['Three sealed bids are in, and nobody can read them for 17 more seconds.', 'invented_number'],
      ['3 sealed bids are in, and nobody can read them for 18 more seconds.', 'invented_number'],
      ['Some sealed bids are in, and nobody can read them for 17 more seconds.', 'dropped_number'],
    ];
    for (const [output, reason] of cases) {
      const handle = createLlmHandler({ fetchImpl: claudeReturns(output) as unknown as typeof fetch });
      const body = await (await handle(post({ intentType: 'ask_bids', facts: FACTS }))).json();
      expect(body).toEqual({ text: FACTS.join(' '), source: 'template', reason, usage: { input_tokens: 210, output_tokens: 31 } });
    }
  });

  it('falls back to the template on a non-200 reply', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    const fetchImpl = vi.fn(async () => Response.json({ type: 'error', error: { type: 'overloaded_error' } }, { status: 529 }));
    const handle = createLlmHandler({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const body = await (await handle(post({ intentType: 'ask_bids', facts: FACTS }))).json();
    expect(body).toEqual({ text: FACTS.join(' '), source: 'template', reason: 'provider_error', usage: { input_tokens: 0, output_tokens: 0 } });
  });

  it('falls back after 4 seconds', async () => {
    vi.useFakeTimers();
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const handle = createLlmHandler({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const pending = handle(post({ intentType: 'ask_bids', facts: FACTS }));
    await vi.advanceTimersByTimeAsync(LLM_TIMEOUT_MS);
    const body = await (await pending).json();
    expect(body).toEqual({ text: FACTS.join(' '), source: 'template', reason: 'timeout', usage: { input_tokens: 0, output_tokens: 0 } });
  });

  it('rate limits one client and still returns the template', async () => {
    let last: Response | null = null;
    for (let i = 0; i < 13; i++) last = await handleLlmRequest(post({ intentType: 'ask_bids', facts: FACTS }, '198.51.100.1'));
    expect(last?.status).toBe(429);
    expect((await last!.json()).source).toBe('template');
    expect((await handleLlmRequest(post({ intentType: 'ask_bids', facts: FACTS }, '198.51.100.2'))).status).toBe(200);
  });
});
