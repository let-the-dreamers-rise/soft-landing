/**
 * Handler for POST /api/llm (mounted in route.ts): rephrases a deterministic
 * template reply conversationally with Claude (Req 10.7, 11.10).
 *
 * Body: `{ intentType, facts }`, where `facts` are the template sentences.
 * Reply: `{ text, source: 'llm' | 'template', model?, reason?, usage }`.
 *
 * - Claude through the Anthropic Messages API. ANTHROPIC_API_KEY and
 *   ANTHROPIC_MODEL are read on the server only and never reach the browser.
 * - The prompt forbids new numbers. {@link checkPhrasing} rejects any output
 *   with a number the facts do not contain, and this handler also rejects
 *   output that drops a number the facts contain.
 * - 4 s timeout. On a missing key, timeout, API error or rejected output, the
 *   template text comes back with `source: 'template'`.
 * - `usage` reports Anthropic input and output tokens (zero when no call was
 *   made or the call failed before a reply), so callers can log the cost.
 * - Input size limits and a per-IP rate limit.
 *
 * Phrasing only: this route never sees or returns an Intent or an amount.
 */
import { checkPhrasing, numbersIn } from '../../../lib/voice/numberGuard';
import { PHRASE_TOPICS, type PhraseTopic } from '../../../lib/voice/types';

export const LLM_TIMEOUT_MS = 4000;
export const MAX_BODY_CHARS = 4096;
export const MAX_FACTS = 8;
export const MAX_FACT_CHARS = 320;

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2023-06-01';
/**
 * Fastest current Claude model (Anthropic models overview, checked Dec 2026; Claude Haiku 3.5 is
 * retired). Haiku 5.5 rejects temperature/top_p/top_k and runs adaptive thinking by default, so the
 * request sets a low effort and leaves room in max_tokens for a short thinking block.
 */
export const ANTHROPIC_DEFAULT_MODEL = 'claude-haiku-5-5';
/** A spoken reply is at most 55 words (about 90 tokens); the rest is headroom for adaptive thinking. */
export const ANTHROPIC_MAX_TOKENS = 512;
export const ANTHROPIC_EFFORT = 'low';

/**
 * USD per million tokens, input and output, for the cost written to the Agent_Ledger.
 * Defaults are Claude Haiku 5.5 base prices; override with ANTHROPIC_PRICE_IN_PER_MTOK and
 * ANTHROPIC_PRICE_OUT_PER_MTOK when ANTHROPIC_MODEL points at another model.
 */
export const DEFAULT_PRICE_IN_PER_MTOK = 0.1;
export const DEFAULT_PRICE_OUT_PER_MTOK = 0.5;

/**
 * Cost of one call in the Agent_Ledger accounting unit: tUSD smallest unit (18 decimals, 1 tUSD
 * counted as 1 USD). Integer maths on micro-dollars so the ledger value is exact and reproducible.
 */
export function llmCostWei(usage: LlmUsage, priceInPerMTok: number, priceOutPerMTok: number): bigint {
  // price per token in 1e-12 USD (pico-dollars): USD/MTok * 1e6
  const picoIn = BigInt(Math.round(priceInPerMTok * 1e6));
  const picoOut = BigInt(Math.round(priceOutPerMTok * 1e6));
  const pico = BigInt(usage.input_tokens) * picoIn + BigInt(usage.output_tokens) * picoOut;
  return pico * 10n ** 6n; // 1e-12 USD -> 1e-18 tUSD
}

function envPrice(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 && process.env[name]?.trim() ? v : fallback;
}

/** What one Claude call cost, handed to the ledger logger. */
export interface LlmCostEvent {
  model: string;
  topic: PhraseTopic;
  usage: LlmUsage;
  costWei: bigint;
  /** Anthropic message id, used as the ledger txRef. */
  messageId: string | null;
}

const SYSTEM_PROMPT = [
  "You are the borrower's loan agent, speaking live on a phone call about their loan on Hedera testnet.",
  'Rewrite the FACTS as one short, natural spoken reply: at most 3 sentences and 55 words.',
  'Rules:',
  '- Use only the facts. Add no new facts, advice, promises or opinions.',
  '- Copy every number exactly as written in the facts, as digits. Never add, drop, round, convert, spell out or compute a number.',
  '- Keep the word "estimate" wherever the facts say estimate.',
  '- If the facts end with an instruction such as "Say land it to accept", keep it word for word at the end.',
  '- Plain speech only: no markdown, lists, emojis or quotes.',
  'Reply with the spoken text only.',
].join('\n');

export interface LlmUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface LlmReply {
  text: string;
  source: 'llm' | 'template';
  /** Anthropic model id, set when Claude produced the text. */
  model?: string;
  /** Why the template was used. */
  reason?: string;
  usage: LlmUsage;
}

interface Body {
  intentType: PhraseTopic;
  facts: string[];
}

const NO_USAGE: LlmUsage = { input_tokens: 0, output_tokens: 0 };

// ---------------------------------------------------------------------------
// Rate limit: token bucket per client IP, per server instance
// ---------------------------------------------------------------------------

const RATE_CAPACITY = 12;
const RATE_REFILL_PER_S = 0.5; // 30 per minute sustained
const MAX_TRACKED_CLIENTS = 5000;
const buckets = new Map<string, { tokens: number; at: number }>();

function clientKey(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || req.headers.get('x-real-ip') || 'unknown';
}

function takeToken(key: string, nowMs: number): boolean {
  const b = buckets.get(key) ?? { tokens: RATE_CAPACITY, at: nowMs };
  const tokens = Math.min(RATE_CAPACITY, b.tokens + ((nowMs - b.at) / 1000) * RATE_REFILL_PER_S);
  if (buckets.size >= MAX_TRACKED_CLIENTS && !buckets.has(key)) {
    const oldest = buckets.keys().next().value;
    if (oldest !== undefined) buckets.delete(oldest);
  }
  if (tokens < 1) {
    buckets.set(key, { tokens, at: nowMs });
    return false;
  }
  buckets.set(key, { tokens: tokens - 1, at: nowMs });
  return true;
}

/** Test hook: clears the rate-limit state. */
export function resetRateLimit(): void {
  buckets.clear();
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

 
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function parseBody(raw: string): Body | null {
  if (raw.length === 0 || raw.length > MAX_BODY_CHARS) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { intentType, facts } = value as { intentType?: unknown; facts?: unknown };
  if (typeof intentType !== 'string' || !(PHRASE_TOPICS as readonly string[]).includes(intentType)) return null;
  if (!Array.isArray(facts) || facts.length === 0 || facts.length > MAX_FACTS) return null;
  const clean: string[] = [];
  for (const f of facts) {
    if (typeof f !== 'string') return null;
    const t = f.trim();
    if (!t || t.length > MAX_FACT_CHARS || CONTROL_CHARS.test(t)) return null;
    clean.push(t);
  }
  return { intentType: intentType as PhraseTopic, facts: clean };
}

/** Rejects phrasing that leaves out a number the facts state (a dropped number changes the meaning). */
function keepsAllNumbers(text: string, facts: readonly string[]): boolean {
  const said = new Set(numbersIn(text));
  return numbersIn(facts.join(' ')).every((n) => said.has(n));
}

// ---------------------------------------------------------------------------
// Claude (Anthropic Messages API)
// ---------------------------------------------------------------------------

function userPrompt(body: Body): string {
  return `TOPIC: ${body.intentType}\nFACTS:\n${body.facts.map((f) => `- ${f}`).join('\n')}`;
}

class ClaudeError extends Error {
  constructor(
    message: string,
    readonly usage: LlmUsage = NO_USAGE,
    readonly messageId: string | null = null,
  ) {
    super(message);
  }
}

function readUsage(value: unknown): LlmUsage {
  const u = (value ?? {}) as { input_tokens?: unknown; output_tokens?: unknown };
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
  return { input_tokens: n(u.input_tokens), output_tokens: n(u.output_tokens) };
}

async function callClaude(
  fetchImpl: typeof fetch,
  key: string,
  model: string,
  body: Body,
  signal: AbortSignal,
): Promise<{ text: string; usage: LlmUsage; messageId: string | null }> {
  const res = await fetchImpl(ANTHROPIC_URL, {
    method: 'POST',
    headers: {
      'x-api-key': key,
      'anthropic-version': ANTHROPIC_VERSION,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: ANTHROPIC_MAX_TOKENS,
      output_config: { effort: ANTHROPIC_EFFORT },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userPrompt(body) }],
    }),
    signal,
  });
  if (!res.ok) throw new ClaudeError(`anthropic_${res.status}`);
  const json = (await res.json()) as {
    id?: unknown;
    content?: { type?: unknown; text?: unknown }[];
    usage?: unknown;
    stop_reason?: unknown;
  };
  const usage = readUsage(json.usage);
  const messageId = typeof json.id === 'string' ? json.id : null;
  if (json.stop_reason === 'refusal') throw new ClaudeError('anthropic_refusal', usage, messageId);
  const text = (json.content ?? [])
    .filter((c) => c?.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text as string)
    .join('');
  if (!text) throw new ClaudeError('anthropic_no_text', usage, messageId);
  return { text, usage, messageId };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

function template(body: Body, reason: string, usage: LlmUsage = NO_USAGE, status = 200): Response {
  const reply: LlmReply = { text: body.facts.join(' '), source: 'template', reason, usage };
  return json(reply, status);
}

export interface LlmHandlerOptions {
  /** Fetch used to call Anthropic. Defaults to the global fetch, read per request. */
  fetchImpl?: typeof fetch;
  /** Timeout for the Anthropic call, ms. Defaults to {@link LLM_TIMEOUT_MS}. */
  timeoutMs?: number;
  /**
   * Called once per Claude call that billed tokens, with the cost in the ledger unit. The route
   * posts it to the Agent_Ledger. Must not throw; it is not awaited by the reply.
   */
  onCost?: (event: LlmCostEvent) => void;
}

/** Builds the POST /api/llm handler. Env vars are read per request so a redeploy is not needed to rotate keys. */
export function createLlmHandler(options: LlmHandlerOptions = {}): (req: Request) => Promise<Response> {
  const timeoutMs = options.timeoutMs ?? LLM_TIMEOUT_MS;
  const reportCost = (model: string, topic: PhraseTopic, usage: LlmUsage, messageId: string | null) => {
    if (usage.input_tokens + usage.output_tokens === 0) return;
    const costWei = llmCostWei(
      usage,
      envPrice('ANTHROPIC_PRICE_IN_PER_MTOK', DEFAULT_PRICE_IN_PER_MTOK),
      envPrice('ANTHROPIC_PRICE_OUT_PER_MTOK', DEFAULT_PRICE_OUT_PER_MTOK),
    );
    try {
      options.onCost?.({ model, topic, usage, costWei, messageId });
    } catch {
      // Cost logging never breaks a reply.
    }
  };
  return async function handle(req: Request): Promise<Response> {
    const declared = Number(req.headers.get('content-length') ?? '0');
    if (declared > MAX_BODY_CHARS * 4) return json({ error: 'body_too_large' }, 413);

    let raw: string;
    try {
      raw = await req.text();
    } catch {
      return json({ error: 'bad_body' }, 400);
    }
    if (raw.length > MAX_BODY_CHARS) return json({ error: 'body_too_large' }, 413);
    const body = parseBody(raw);
    if (!body) return json({ error: 'invalid_request' }, 400);

    if (!takeToken(clientKey(req), Date.now())) return template(body, 'rate_limited', NO_USAGE, 429);

    const key = process.env.ANTHROPIC_API_KEY?.trim();
    if (!key) return template(body, 'no_api_key');
    const model = process.env.ANTHROPIC_MODEL?.trim() || ANTHROPIC_DEFAULT_MODEL;
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const { text, usage, messageId } = await callClaude(fetchImpl, key, model, body, controller.signal);
      reportCost(model, body.intentType, usage, messageId);
      const check = checkPhrasing(text, body.facts);
      if (!check.ok) return template(body, check.reason, usage);
      if (!keepsAllNumbers(check.text, body.facts)) return template(body, 'dropped_number', usage);
      const reply: LlmReply = { text: check.text, source: 'llm', model, usage };
      return json(reply);
    } catch (err) {
      const reason = controller.signal.aborted ? 'timeout' : (err as Error)?.message === 'anthropic_refusal' ? 'refusal' : 'provider_error';
      if (err instanceof ClaudeError) reportCost(model, body.intentType, err.usage, err.messageId);
      if (process.env.NODE_ENV !== 'test') {
        console.warn(`[api/llm] anthropic ${reason}: ${(err as Error)?.message ?? String(err)}`);
      }
      return template(body, reason, err instanceof ClaudeError ? err.usage : NO_USAGE);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Default handler, using the global fetch. */
export const handleLlmRequest = createLlmHandler();
