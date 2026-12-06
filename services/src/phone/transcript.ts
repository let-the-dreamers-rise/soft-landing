/**
 * Call transcripts on disk: logs/calls/<call id>.json, one file per call, for every carrier.
 *
 * The store listens to the CallLog bus (what was heard, said, done or refused, with HCS links once
 * consensus lands) and the voice loop adds per-turn latency, barge-ins and the carrier mode. Phone
 * numbers never reach the file: CallLog text is already cleaned, and `meta` takes masked numbers only.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashscanTxUrl } from './callSession.js';
import type { BusEvent, CallLog } from './callLog.js';

export interface TurnLatency {
  turn: number;
  /** VAD endpointing: silence waited for after the caller stopped talking. */
  endpointMs: number;
  sttMs: number;
  /** Prompt handed to the CallSession until its first reply text (loan read + Claude or templates). */
  thinkMs: number;
  /** First reply text until its first audio frame went to the carrier. */
  ttsMs: number;
  /** End of the caller's speech decision (VAD) until our first audio frame: the latency to beat (1.5 s). */
  totalMs: number;
  heard: string;
}

export interface TranscriptEntry {
  at: number;
  /** Call_Event sequence number (bus entries only). */
  seq?: number;
  kind: string;
  text: string;
  intent?: string | null;
  txId?: string | null;
  hashscanUrl?: string | null;
  hcsUrl?: string | null;
}

export interface CallTranscript {
  callId: string;
  provider: string;
  mode: string;
  loanId: string | null;
  borrower: string | null;
  startedAt: number;
  endedAt: number | null;
  stt: string | null;
  tts: string | null;
  brain: string | null;
  fallbackReason: string | null;
  entries: TranscriptEntry[];
  turns: TurnLatency[];
  bargeIns: number;
  summary: { turns: number; medianTotalMs: number | null; maxTotalMs: number | null; under1500: number } | null;
}

const SAFE_ID = /[^A-Za-z0-9_-]/g;

/** The call id as CallSession and every Call_Event carry it. */
export function callKey(callId: string): string {
  return callId.replace(SAFE_ID, '').slice(0, 64) || 'unknown-call';
}

export function transcriptPath(dir: string, callId: string): string {
  return join(dir, `${callId.replace(SAFE_ID, '').slice(0, 80) || 'unknown-call'}.json`);
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
}

export function summarise(turns: readonly TurnLatency[]): CallTranscript['summary'] {
  if (!turns.length) return { turns: 0, medianTotalMs: null, maxTotalMs: null, under1500: 0 };
  const totals = turns.map((t) => t.totalMs);
  return { turns: turns.length, medianTotalMs: median(totals), maxTotalMs: Math.max(...totals), under1500: totals.filter((x) => x < 1500).length };
}

export class TranscriptStore {
  private readonly calls = new Map<string, CallTranscript>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly off: (() => void) | null;
  private readonly now: () => number;

  constructor(
    private readonly o: { dir: string; log?: CallLog; now?: () => number; defaults?: Partial<Pick<CallTranscript, 'provider' | 'stt' | 'tts' | 'brain'>> },
  ) {
    this.now = o.now ?? Date.now;
    this.off = o.log ? o.log.subscribe((e) => this.onBus(e)) : null;
  }

  /** Creates or updates the call's header fields. */
  meta(callId: string, fields: Partial<Omit<CallTranscript, 'callId' | 'entries' | 'turns' | 'summary'>>): CallTranscript {
    const t = this.get(callId);
    Object.assign(t, fields);
    this.schedule(callId);
    return t;
  }

  entry(callId: string, e: Omit<TranscriptEntry, 'at'> & { at?: number }): void {
    const t = this.get(callId);
    t.entries.push({ at: e.at ?? this.now(), ...e });
    this.schedule(callId);
  }

  latency(callId: string, l: TurnLatency): void {
    const t = this.get(callId);
    t.turns.push(l);
    t.summary = summarise(t.turns);
    this.schedule(callId);
  }

  bargeIn(callId: string): void {
    const t = this.get(callId);
    t.bargeIns += 1;
    this.entry(callId, { kind: 'barge_in', text: 'The borrower spoke over the agent; playback cleared.' });
  }

  /** Marks the call over and writes it now. Returns the file path. */
  end(callId: string): string {
    const t = this.get(callId);
    t.endedAt ??= this.now();
    t.summary = summarise(t.turns);
    return this.write(callId);
  }

  has(callId: string): boolean {
    return this.calls.has(callKey(callId));
  }

  snapshot(callId: string): CallTranscript | null {
    const t = this.calls.get(callKey(callId));
    return t ? (JSON.parse(JSON.stringify(t)) as CallTranscript) : null;
  }

  /** Writes every open call and stops listening. */
  close(): void {
    this.off?.();
    for (const id of this.calls.keys()) this.write(id);
  }

  write(rawId: string): string {
    const t = this.get(rawId);
    const callId = t.callId;
    const timer = this.timers.get(callId);
    if (timer) clearTimeout(timer);
    this.timers.delete(callId);
    mkdirSync(this.o.dir, { recursive: true });
    const path = transcriptPath(this.o.dir, callId);
    writeFileSync(path, `${JSON.stringify(t, null, 2)}\n`);
    return path;
  }

  private get(rawId: string): CallTranscript {
    // Same id the CallSession uses (it drops characters such as Telnyx's "v3:" colon).
    const callId = callKey(rawId);
    let t = this.calls.get(callId);
    if (!t) {
      t = {
        callId,
        provider: this.o.defaults?.provider ?? 'unknown',
        mode: 'unknown',
        loanId: null,
        borrower: null,
        startedAt: this.now(),
        endedAt: null,
        stt: this.o.defaults?.stt ?? null,
        tts: this.o.defaults?.tts ?? null,
        brain: this.o.defaults?.brain ?? null,
        fallbackReason: null,
        entries: [],
        turns: [],
        bargeIns: 0,
        summary: null,
      };
      this.calls.set(callId, t);
    }
    return t;
  }

  private schedule(rawId: string): void {
    const callId = callKey(rawId);
    if (this.timers.has(callId)) return;
    const timer = setTimeout(() => {
      this.timers.delete(callId);
      try {
        this.write(callId);
      } catch {
        // a full disk never breaks the call
      }
    }, 1000);
    timer.unref?.();
    this.timers.set(callId, timer);
  }

  private onBus(e: BusEvent): void {
    if (e.kind === 'event') {
      const m = e.message;
      const t = this.get(m.callId);
      t.loanId ??= m.loanId;
      this.entry(m.callId, {
        at: m.at,
        seq: m.seq,
        kind: m.event,
        text: m.text,
        intent: m.intent,
        txId: m.txId,
        hashscanUrl: m.event === 'action' && m.txId ? hashscanTxUrl(m.txId) : null,
      });
      if (m.event === 'ended') this.end(m.callId);
    } else if (e.kind === 'hcs') {
      const t = this.calls.get(callKey(e.callId));
      const entry = t?.entries.find((x) => x.seq === e.seq);
      if (entry) entry.hcsUrl = e.hashscanUrl;
      if (t) this.schedule(e.callId);
    }
  }
}
