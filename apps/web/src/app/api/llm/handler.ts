/**
 * Handler for POST /api/llm (mounted in route.ts): rephrases a deterministic
 * template reply conversationally (Req 10.7, 11.10).
 *
 * Body: `{ intentType, facts }`, where `facts` are the template sentences.
 * Reply: `{ text, source: 'llm' | 'template', provider?, reason? }`.
 *
 * - Groq (OpenAI-compatible chat completions) with GROQ_API_KEY, or Gemini
 *   with GEMINI_API_KEY when only that is set. Keys stay on the server.
 * - The prompt forbids new numbers, and {@link checkPhrasing} rejects any
 *   output with a number the facts do not contain.
 * - 4 s timeout. On a missing key, timeout, provider error or rejected
 *   output, the template text comes back with `source: 'template'`.
 * - Input size limits and a per-IP rate limit.
 *
 * Phrasing only: this route never sees or returns an Intent or an amount.
 */
import { checkPhrasing } from '../../../lib/voice/numberGuard';
import { PHRASE_TOPICS, type PhraseTopic } from '../../../lib/voice/types';

export const LLM_TIMEOUT_MS = 4000;
export const MAX_BODY_CHARS = 4096;
export const MAX_FACTS = 8;
export const MAX_FACT_CHARS = 320;

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-20b';
const GEMINI_DEFAULT_MODEL = 'gemini-2.5-flash-lite';

const SYSTEM_PROMPT = [
  "You are the borrower's loan agent, speaking live on a phone call about their loan on Hedera testnet.",
  'Rewrite the FACTS as one short, natural spoken reply: at most 3 sentences and 55 words.',
  'Rules:',
  '- Use only the facts. Add no new facts, advice, promises or opinions.',
  '- Copy every number exactly as written in the facts, as digits. Never add, round, convert, spell out or compute a number.',
  '- Keep the word "estimate" wherever the facts say estimate.',
  '- If the facts end with an instruction such as "Say land it to accept", keep it word for word at the end.',
  '- Plain speech only: no markdown, lists, emojis or quotes.',
  'Reply with the spoken text only.',
].join('\n');

type Provider = 'groq' | 'gemini';

interface Body {
  intentType: PhraseTopic;
  facts: string[];
}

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

// eslint-disable-next-line no-control-regex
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

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

function userPrompt(body: Body): string {
  return `TOPIC: ${body.intentType}\nFACTS:\n${body.facts.map((f) => `- ${f}`).join('\n')}`;
}

async function callGroq(key: string, body: Body, signal: AbortSignal): Promise<string> {
  const model = process.env.GROQ_MODEL || GROQ_DEFAULT_MODEL;
  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt(body) },
      ],
      temperature: 0.5,
      max_completion_tokens: 400,
      // GPT-OSS reasons before answering; keep it short and out of the reply.
      ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low', include_reasoning: false } : {}),
    }),
    signal,
  });
  if (!res.ok) throw new Error(`groq_${res.status}`);
  const json = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  const text = json.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new Error('groq_no_text');
  return text;
}

async function callGemini(key: string, body: Body, signal: AbortSignal): Promise<string> {
  const model = encodeURIComponent(process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL);
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt(body) }] }],
      generationConfig: { temperature: 0.5, maxOutputTokens: 200 },
    }),
    signal,
  });
  if (!res.ok) throw new Error(`gemini_${res.status}`);
  const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] };
  const parts = json.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('');
  if (!text) throw new Error('gemini_no_text');
  return text;
}

function provider(): { name: Provider; key: string } | null {
  const groq = process.env.GROQ_API_KEY?.trim();
  if (groq) return { name: 'groq', key: groq };
  const gemini = process.env.GEMINI_API_KEY?.trim();
  if (gemini) return { name: 'gemini', key: gemini };
  return null;
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

function template(body: Body, reason: string, status = 200): Response {
  return json({ text: body.facts.join(' '), source: 'template', reason }, status);
}

export async function handleLlmRequest(req: Request): Promise<Response> {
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

  if (!takeToken(clientKey(req), Date.now())) return template(body, 'rate_limited', 429);

  const p = provider();
  if (!p) return template(body, 'no_api_key');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  try {
    const output =
      p.name === 'groq' ? await callGroq(p.key, body, controller.signal) : await callGemini(p.key, body, controller.signal);
    const check = checkPhrasing(output, body.facts);
    if (!check.ok) return template(body, check.reason);
    return json({ text: check.text, source: 'llm', provider: p.name });
  } catch (err) {
    const reason = controller.signal.aborted ? 'timeout' : 'provider_error';
    if (process.env.NODE_ENV !== 'test') console.warn(`[api/llm] ${p.name} ${reason}: ${(err as Error)?.message ?? String(err)}`);
    return template(body, reason);
  } finally {
    clearTimeout(timer);
  }
}
