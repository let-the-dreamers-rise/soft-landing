/**
 * Which phone lines the Phone_Brain may reword: the same rule as the Call_Screen
 * (apps/web/src/lib/voice/phrase.ts). Only the risk and do-nothing answers, where a natural reply
 * matters and a second of latency does not. The opening, the bid countdown, the winner,
 * read-backs, refusals and confirmations are always spoken from the template.
 */
import type { PhraseTopic, SpeechLine } from '@soft-landing/core/voice/types';

export const PHONE_PHRASED_TOPICS: ReadonlySet<PhraseTopic> = new Set<PhraseTopic>(['ask_risk', 'ask_do_nothing']);

export function shouldPhraseOnPhone(line: SpeechLine): boolean {
  return line.kind === 'reply' && line.topic !== undefined && PHONE_PHRASED_TOPICS.has(line.topic) && Boolean(line.facts?.length);
}
