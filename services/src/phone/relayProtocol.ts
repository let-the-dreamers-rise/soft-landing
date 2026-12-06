/**
 * Twilio ConversationRelay WebSocket messages (docs: "Getting and sending WebSocket messages").
 * Incoming messages are validated field by field; anything malformed or unknown is dropped,
 * never thrown. Outgoing messages carry only the fields Twilio accepts, because unknown fields
 * are rejected with error 64107.
 */

export const MAX_RELAY_MESSAGE_BYTES = 64 * 1024;

export type RelayIn =
  | {
      type: 'setup';
      sessionId: string;
      callSid: string;
      from: string;
      to: string;
      direction: string;
      customParameters: Record<string, string>;
    }
  | { type: 'prompt'; voicePrompt: string; last: boolean; lang: string | null }
  | { type: 'interrupt'; utteranceUntilInterrupt: string; durationUntilInterruptMs: number }
  | { type: 'dtmf'; digit: string }
  | { type: 'error'; description: string }
  | { type: 'info' };

export type RelayOut =
  | { type: 'text'; token: string; last: boolean; interruptible?: boolean; preemptible?: boolean }
  | { type: 'end'; handoffData?: string };

const str = (x: unknown, max = 4000): string | null => (typeof x === 'string' && x.length <= max ? x : null);

/** Parses one WebSocket frame. Returns null for anything that is not a well-formed relay message. */
export function parseRelayMessage(raw: unknown): RelayIn | null {
  let text: string;
  if (typeof raw === 'string') text = raw;
  else if (raw instanceof Buffer) text = raw.toString('utf8');
  else if (Array.isArray(raw) && raw.every((b) => b instanceof Buffer)) text = Buffer.concat(raw as Buffer[]).toString('utf8');
  else if (raw instanceof ArrayBuffer) text = Buffer.from(raw).toString('utf8');
  else return null;
  if (Buffer.byteLength(text) > MAX_RELAY_MESSAGE_BYTES) return null;
  let m: Record<string, unknown>;
  try {
    const v = JSON.parse(text) as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
    m = v as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (m['type']) {
    case 'setup': {
      const callSid = str(m['callSid'], 64);
      if (!callSid) return null;
      const params: Record<string, string> = {};
      const cp = m['customParameters'];
      if (cp && typeof cp === 'object' && !Array.isArray(cp)) {
        for (const [k, v] of Object.entries(cp as Record<string, unknown>)) {
          if (typeof v === 'string' && k.length <= 64 && v.length <= 256) params[k] = v;
        }
      }
      return {
        type: 'setup',
        sessionId: str(m['sessionId'], 64) ?? '',
        callSid,
        from: str(m['from'], 32) ?? '',
        to: str(m['to'], 32) ?? '',
        direction: str(m['direction'], 32) ?? '',
        customParameters: params,
      };
    }
    case 'prompt': {
      const voicePrompt = str(m['voicePrompt']);
      if (voicePrompt === null) return null;
      return { type: 'prompt', voicePrompt, last: m['last'] !== false, lang: str(m['lang'], 16) };
    }
    case 'interrupt':
      return {
        type: 'interrupt',
        utteranceUntilInterrupt: str(m['utteranceUntilInterrupt']) ?? '',
        durationUntilInterruptMs: typeof m['durationUntilInterruptMs'] === 'number' ? m['durationUntilInterruptMs'] : 0,
      };
    case 'dtmf': {
      const digit = str(m['digit'], 4);
      return digit === null ? null : { type: 'dtmf', digit };
    }
    case 'error':
      return { type: 'error', description: str(m['description'], 1000) ?? 'unknown error' };
    case 'info':
      return { type: 'info' };
    default:
      return null;
  }
}

/** One spoken reply: the whole text as a single final token, interruptible by the caller's speech. */
export function textMessage(text: string, interruptible = true): RelayOut {
  return { type: 'text', token: text, last: true, interruptible };
}

export function endMessage(reason: string): RelayOut {
  return { type: 'end', handoffData: JSON.stringify({ reason }) };
}
