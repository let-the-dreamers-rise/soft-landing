/**
 * X-Twilio-Signature validation (Requirement 27.15), per Twilio's webhook security docs:
 * HMAC-SHA1, keyed with the auth token, over the full public URL followed by every POST
 * parameter name and value sorted by name; base64. ConversationRelay signs the WebSocket
 * handshake the same way over the wss URL with no parameters.
 *
 * Tests check these signatures against the official `twilio` package.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export type TwilioParams = Record<string, string | readonly string[]>;

/** The signature Twilio sends for `url` and `params`. */
export function twilioSignature(authToken: string, url: string, params: TwilioParams = {}): string {
  let data = url;
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    const values = Array.isArray(value) ? [...value].sort() : [value as string];
    for (const v of values) data += key + v;
  }
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

/** The URL with and without an explicit default port, as Twilio's own validator tries both. */
export function urlVariants(url: string): string[] {
  try {
    const u = new URL(url);
    const defaultPort = u.protocol === 'https:' || u.protocol === 'wss:' ? '443' : u.protocol === 'http:' || u.protocol === 'ws:' ? '80' : '';
    const withPort = new URL(url);
    if (!u.port && defaultPort) {
      // URL drops default ports, so splice it in by hand.
      return [url, url.replace(`${u.protocol}//${u.host}`, `${u.protocol}//${u.hostname}:${defaultPort}`)];
    }
    withPort.port = '';
    return [url, withPort.toString()];
  } catch {
    return [url];
  }
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * True when `signature` matches `url` (or its port variant) and `params`. False for a missing
 * token, a missing signature, or any mismatch. Never throws.
 */
export function isValidTwilioSignature(
  authToken: string,
  signature: string | null | undefined,
  url: string,
  params: TwilioParams = {},
): boolean {
  if (!authToken || !signature || typeof signature !== 'string') return false;
  try {
    return urlVariants(url).some((u) => safeEqual(twilioSignature(authToken, u, params), signature));
  } catch {
    return false;
  }
}

/** Parses an application/x-www-form-urlencoded body into Twilio params (repeated keys become arrays). */
export function parseForm(body: string): TwilioParams {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of new URLSearchParams(body)) {
    const prev = out[k];
    if (prev === undefined) out[k] = v;
    else out[k] = Array.isArray(prev) ? [...prev, v] : [prev, v];
  }
  return out;
}

/** First value of a form param, or null. */
export function param(params: TwilioParams, name: string): string | null {
  const v = params[name];
  if (v === undefined) return null;
  return Array.isArray(v) ? (v[0] ?? null) : (v as string);
}
