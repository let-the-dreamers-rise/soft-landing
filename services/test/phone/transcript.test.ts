/** Call transcripts on disk, fed by a real CallLog bus. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CallLog } from '../../src/phone/callLog.js';
import { maskPhone } from '../../src/phone/config.js';
import { summarise, TranscriptStore, transcriptPath, type CallTranscript, type TurnLatency } from '../../src/phone/transcript.js';
import { NOW } from './helpers.js';

const CALL = 'CA00000000000000000000000000000abc';

let dir: string;
let clock: number;
let log: CallLog;
let store: TranscriptStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sl-transcript-'));
  clock = NOW;
  log = new CallLog({ submit: null, now: () => clock, log: () => {} });
  store = new TranscriptStore({ dir, log, now: () => clock, defaults: { provider: 'vonage', stt: 'deepgram', tts: 'deepgram', brain: 'claude' } });
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const lat = (turn: number, totalMs: number): TurnLatency => ({ turn, endpointMs: 200, sttMs: 100, thinkMs: 300, ttsMs: 100, totalMs, heard: 'how is my loan' });
const readFile = (id = CALL) => JSON.parse(readFileSync(transcriptPath(dir, id), 'utf8')) as CallTranscript;

describe('TranscriptStore over the CallLog bus', () => {
  it('turns bus events into entries with seq, and fills defaults and the loan id', () => {
    log.emit({ callId: CALL, loanId: '7', dir: 'outbound', event: 'answered', text: 'Call answered.' });
    clock += 1000;
    log.emit({ callId: CALL, loanId: '7', dir: 'outbound', event: 'heard', text: 'how is my loan', intent: 'status' });
    const t = store.snapshot(CALL)!;
    expect(t).toMatchObject({ callId: CALL, provider: 'vonage', stt: 'deepgram', tts: 'deepgram', brain: 'claude', loanId: '7', startedAt: NOW, endedAt: null, bargeIns: 0 });
    expect(t.entries.map((e) => [e.seq, e.kind, e.text, e.at])).toEqual([
      [0, 'answered', 'Call answered.', NOW],
      [1, 'heard', 'how is my loan', NOW + 1000],
    ]);
    expect(t.entries[1]!.intent).toBe('status');
    expect(t.entries[0]!.hashscanUrl).toBeNull();
    expect(store.has(CALL)).toBe(true);
    expect(store.has('CA-other')).toBe(false);
    expect(store.snapshot('CA-other')).toBeNull();
  });

  it("links an 'action' with a txId to HashScan, and only actions", () => {
    log.emit({ callId: CALL, loanId: '7', dir: 'outbound', event: 'action', text: 'Landed.', intent: 'land', txId: '0.0.12345@1796500000.000000001' });
    log.emit({ callId: CALL, loanId: '7', dir: 'outbound', event: 'recording', text: 'Recorded.', txId: 'RE0123' });
    log.emit({ callId: CALL, loanId: '7', dir: 'outbound', event: 'action', text: 'Refused.' });
    const [action, recording, noTx] = store.snapshot(CALL)!.entries;
    expect(action!.txId).toBe('0.0.12345@1796500000.000000001');
    expect(action!.hashscanUrl).toBe('https://hashscan.io/testnet/transaction/0.0.12345@1796500000.000000001');
    expect(recording!.hashscanUrl).toBeNull();
    expect(noTx!.hashscanUrl).toBeNull();
  });

  it("writes logs/calls/<id>.json when an 'ended' event arrives", () => {
    log.emit({ callId: CALL, loanId: '7', dir: 'inbound', event: 'answered', text: 'Call answered.' });
    expect(existsSync(transcriptPath(dir, CALL))).toBe(false);
    clock += 42_000;
    log.emit({ callId: CALL, loanId: '7', dir: 'inbound', event: 'ended', text: 'Call ended.' });
    const t = readFile();
    expect(t.endedAt).toBe(NOW + 42_000);
    expect(t.entries.map((e) => e.kind)).toEqual(['answered', 'ended']);
    expect(t.summary).toEqual({ turns: 0, medianTotalMs: null, maxTotalMs: null, under1500: 0 });
  });

  it('adds the HCS link to the entry with the same seq', async () => {
    const hlog = new CallLog({ submit: async (m) => ({ hashscanUrl: `https://hashscan.io/testnet/topic/0.0.99/message/${m.seq + 1}`, sequenceNumber: m.seq + 1 }), now: () => clock, log: () => {} });
    const hstore = new TranscriptStore({ dir, log: hlog, now: () => clock });
    hlog.emit({ callId: 'CA-h', loanId: '7', dir: 'outbound', event: 'answered', text: 'a' });
    hlog.emit({ callId: 'CA-h', loanId: '7', dir: 'outbound', event: 'said', text: 'b' });
    await hlog.flush();
    expect(hstore.snapshot('CA-h')!.entries.map((e) => e.hcsUrl)).toEqual([
      'https://hashscan.io/testnet/topic/0.0.99/message/1',
      'https://hashscan.io/testnet/topic/0.0.99/message/2',
    ]);
    hstore.close();
  });
});

describe('latency, barge-ins and the file', () => {
  it('latency() keeps the summary: median, max and turns under 1.5 s', () => {
    store.latency(CALL, lat(1, 900));
    expect(store.snapshot(CALL)!.summary).toEqual({ turns: 1, medianTotalMs: 900, maxTotalMs: 900, under1500: 1 });
    store.latency(CALL, lat(2, 1600));
    expect(store.snapshot(CALL)!.summary).toEqual({ turns: 2, medianTotalMs: 1250, maxTotalMs: 1600, under1500: 1 });
    store.latency(CALL, lat(3, 1200));
    store.latency(CALL, lat(4, 1500));
    store.latency(CALL, lat(5, 700));
    expect(store.snapshot(CALL)!.summary).toEqual({ turns: 5, medianTotalMs: 1200, maxTotalMs: 1600, under1500: 3 });
    expect(store.snapshot(CALL)!.turns).toHaveLength(5);
    expect(summarise([])).toEqual({ turns: 0, medianTotalMs: null, maxTotalMs: null, under1500: 0 });
  });

  it('bargeIn() counts and leaves an entry', () => {
    store.bargeIn(CALL);
    store.bargeIn(CALL);
    const t = store.snapshot(CALL)!;
    expect(t.bargeIns).toBe(2);
    expect(t.entries.filter((e) => e.kind === 'barge_in')).toHaveLength(2);
  });

  it('sanitises the file name', () => {
    expect(transcriptPath(dir, '../../etc/passwd')).toBe(join(dir, 'etcpasswd.json'));
    expect(transcriptPath(dir, 'call id:with/odd\\chars?')).toBe(join(dir, 'callidwithoddchars.json'));
    expect(transcriptPath(dir, '../..')).toBe(join(dir, 'unknown-call.json'));
    expect(transcriptPath(dir, 'x'.repeat(200))).toBe(join(dir, `${'x'.repeat(80)}.json`));
    const path = store.end('../evil/CA1');
    expect(path).toBe(join(dir, 'evilCA1.json'));
    expect(existsSync(path)).toBe(true);
  });

  it('meta takes a masked number, and no phone number reaches the file', () => {
    const number = '+919876543210';
    store.meta(CALL, { provider: 'exotel', mode: 'stream', borrower: maskPhone(number), loanId: '7' });
    log.emit({ callId: CALL, loanId: '7', dir: 'inbound', event: 'heard', text: `call me back on ${number} please` });
    log.emit({ callId: CALL, loanId: '7', dir: 'inbound', event: 'said', text: 'Your number is +91 98765 43210, right?' });
    store.latency(CALL, lat(1, 800));
    const path = store.end(CALL);
    const raw = readFileSync(path, 'utf8');
    expect(raw).not.toContain('+91');
    expect(raw).not.toMatch(/9876543210|98765 43210/);
    const t = JSON.parse(raw) as CallTranscript;
    expect(t.borrower).toBe('ending 3210');
    expect(t).toMatchObject({ provider: 'exotel', mode: 'stream', loanId: '7' });
    expect(t.entries.map((e) => e.text)).toEqual(['call me back on [number removed] please', 'Your number is [number removed], right?']);
  });

  it('close() writes every open call', () => {
    store.meta('CA-a', { mode: 'gather' });
    store.meta('CA-b', { mode: 'relay' });
    store.close();
    expect(readFile('CA-a').mode).toBe('gather');
    expect(readFile('CA-b').mode).toBe('relay');
  });
});
