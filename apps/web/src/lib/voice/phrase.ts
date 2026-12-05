/**
 * Client side of LLM phrasing. Sends a line's facts to `/api/llm` and returns
 * the conversational version, or the template text when the request fails,
 * takes longer than the budget (4 s, Req 10.7), or the reply fails the
 * number guard. Lines without a topic (read-backs, confirmations, refusals)
 * are never sent.
 */
import { checkPhrasing } from './numberGuard';
import type { PhraseTopic, SpeechLine } from './types';

export interface Phrased {
  text: string;
  source: 'llm' | 'template';
}

export type Phraser = (line: SpeechLine) => Promise<Phrased>;

/** Requirement 10.7: fall back to the template after 4 seconds. */
export const PHRASE_TIMEOUT_MS = 4000;

/** Speaks templates only. Used when the LLM is switched off. */
export const templatePhraser: Phraser = async (line) => ({ text: line.text, source: 'template' });

/**
 * Topics phrased live by the LLM: the open questions, where a natural answer
 * matters and a second of latency does not. The opening, the bids countdown
 * and the winner announcement are timing-critical in the hero sequence (the
 * seconds left must match the countdown on screen), so they are always
 * spoken from the template at once.
 */
export const LIVE_PHRASED_TOPICS: ReadonlySet<PhraseTopic> = new Set<PhraseTopic>(['ask_risk', 'ask_do_nothing']);

/** True when `line` is sent to the LLM for phrasing. */
export function shouldPhrase(line: SpeechLine): boolean {
  return line.kind === 'reply' && line.topic !== undefined && LIVE_PHRASED_TOPICS.has(line.topic) && Boolean(line.facts?.length);
}

export function createLlmPhraser(options: { endpoint?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Phraser {
  const endpoint = options.endpoint ?? '/api/llm';
  const timeoutMs = options.timeoutMs ?? PHRASE_TIMEOUT_MS;
  return async (line) => {
    const fallback: Phrased = { text: line.text, source: 'template' };
    if (!shouldPhrase(line) || !line.topic || !line.facts) return fallback;
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    if (typeof doFetch !== 'function') return fallback;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ intentType: line.topic, facts: line.facts }),
        signal: controller.signal,
      });
      if (!res.ok) return fallback;
      const body = (await res.json()) as { text?: unknown; source?: unknown };
      if (body.source !== 'llm' || typeof body.text !== 'string') return fallback;
      const check = checkPhrasing(body.text, line.facts);
      return check.ok ? { text: check.text, source: 'llm' } : fallback;
    } catch {
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  };
}
