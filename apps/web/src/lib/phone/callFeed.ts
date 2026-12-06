/**
 * The cockpit's view of phone calls (Requirement 27.17): folds Call_Events from the Call_Topic
 * (mirror node) and from the Phone_Call_Service's SSE stream into one transcript per call. Both
 * sources carry the same `callId` and `seq`, so an event seen twice is merged, and the HCS link
 * is attached when consensus is reached. Pure, so it is unit tested in node.
 */
import { validateHcsMessage, type CallMessage } from '@soft-landing/core';

export interface FeedItem {
  message: CallMessage;
  /** HashScan link to the HCS message, once it is on the Call_Topic. */
  hcsUrl: string | null;
}

export type CallFeed = ReadonlyMap<string, FeedItem>;

export const EMPTY_FEED: CallFeed = new Map();

const key = (callId: string, seq: number) => `${callId}:${seq}`;

/** Adds or merges one Call_Event. Returns the same map when nothing changed. */
export function applyCallMessage(feed: CallFeed, message: CallMessage, hcsUrl: string | null = null): CallFeed {
  const k = key(message.callId, message.seq);
  const prev = feed.get(k);
  if (prev && (prev.hcsUrl || !hcsUrl)) return feed;
  const next = new Map(feed);
  next.set(k, { message: prev?.message ?? message, hcsUrl: hcsUrl ?? prev?.hcsUrl ?? null });
  return next;
}

/** One SSE frame from the Phone_Call_Service (`/events`). Anything malformed is ignored. */
export function applyStreamFrame(feed: CallFeed, raw: string): CallFeed {
  let e: unknown;
  try {
    e = JSON.parse(raw);
  } catch {
    return feed;
  }
  const frame = e as { kind?: unknown; message?: unknown; callId?: unknown; seq?: unknown; hashscanUrl?: unknown };
  if (frame.kind === 'event') {
    const v = validateHcsMessage(frame.message);
    return v.ok && v.message.type === 'call' ? applyCallMessage(feed, v.message) : feed;
  }
  if (frame.kind === 'hcs' && typeof frame.callId === 'string' && typeof frame.seq === 'number' && typeof frame.hashscanUrl === 'string') {
    const prev = feed.get(key(frame.callId, frame.seq));
    if (!prev || prev.hcsUrl || !/^https:\/\/hashscan\.io\//.test(frame.hashscanUrl)) return feed;
    const next = new Map(feed);
    next.set(key(frame.callId, frame.seq), { ...prev, hcsUrl: frame.hashscanUrl });
    return next;
  }
  return feed;
}

export type CallStatus = 'dialing' | 'ringing' | 'live' | 'ended';

export interface CallView {
  callId: string;
  loanId: string;
  dir: 'outbound' | 'inbound';
  status: CallStatus;
  items: FeedItem[];
  startedAt: number;
  lastAt: number;
  /** Set once Twilio reports the recording. */
  recording: { sid: string; text: string } | null;
}

const LIVE_EVENTS = new Set(['answered', 'heard', 'said', 'action', 'refused']);

/** The most recent call for `loanId` (or any loan when null), with its transcript in order. */
export function latestCall(feed: CallFeed, loanId: string | null): CallView | null {
  const byCall = new Map<string, FeedItem[]>();
  for (const item of feed.values()) {
    if (loanId !== null && item.message.loanId !== loanId) continue;
    const list = byCall.get(item.message.callId) ?? [];
    list.push(item);
    byCall.set(item.message.callId, list);
  }
  let best: { callId: string; items: FeedItem[]; startedAt: number } | null = null;
  for (const [callId, items] of byCall) {
    const startedAt = Math.min(...items.map((i) => i.message.at));
    if (!best || startedAt > best.startedAt) best = { callId, items, startedAt };
  }
  if (!best) return null;
  const items = [...best.items].sort((a, b) => a.message.seq - b.message.seq);
  let status: CallStatus = 'dialing';
  for (const i of items) {
    const e = i.message.event;
    if (e === 'ended') status = 'ended';
    else if (status !== 'ended' && LIVE_EVENTS.has(e)) status = 'live';
    else if (status === 'dialing' && e === 'ringing') status = 'ringing';
  }
  const rec = items.find((i) => i.message.event === 'recording' && i.message.txId);
  const first = items[0]!.message;
  return {
    callId: best.callId,
    loanId: first.loanId,
    dir: first.dir,
    status,
    items,
    startedAt: best.startedAt,
    lastAt: Math.max(...items.map((i) => i.message.at)),
    recording: rec ? { sid: rec.message.txId!, text: rec.message.text } : null,
  };
}

/** "1:07" for a call duration. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** HashScan link for an action's transaction (EVM hash or Hedera transaction id). */
export function txLink(txId: string): string | null {
  if (/^0x[0-9a-fA-F]{64}$/.test(txId)) return `https://hashscan.io/testnet/transaction/${txId}`;
  const m = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/.exec(txId);
  if (m) return `https://hashscan.io/testnet/transaction/${m[1]}-${m[2]}-${m[3]}`;
  return null;
}
