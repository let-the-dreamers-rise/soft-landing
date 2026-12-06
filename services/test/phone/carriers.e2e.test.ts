/**
 * The conversation loop end to end for every streaming carrier, with no network: the real phone
 * server and CallScheduler, each carrier's real REST request builder and media adapter, and a
 * SIMULATED carrier (src/phone/sim.ts) that answers the REST call, opens our media socket with
 * that carrier's frame format and speaks tone bursts. STT is scripted, TTS is a tone, the chain
 * is a fixture loan in its consent phase.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scriptedStt, simulatedCarriers, simulatedChain, toneTts } from '../../src/phone/sim.js';
import { startPhoneService, type PhoneService } from '../../src/phone/run.js';
import type { CallTranscript } from '../../src/phone/transcript.js';
import type { ProviderName } from '../../src/phone/providers/types.js';
import { templateBrain } from './helpers.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const BASE = {
  MY_PHONE: '+919876543210',
  PHONE_PUBLIC_URL: 'https://sim.example.com',
  PHONE_AGENT_PRIVATE_KEY: `0x${randomBytes(32).toString('hex')}`,
  PHONE_LOAN_ID: '7',
  OPERATOR_ID: '',
  OPERATOR_KEY: '',
};

const CARRIER_ENV: Record<'exotel' | 'vonage' | 'telnyx', Record<string, string>> = {
  exotel: { EXOTEL_API_KEY: 'simkey', EXOTEL_API_TOKEN: 'simtoken', EXOTEL_SID: 'simaccount', EXOTEL_SUBDOMAIN: 'api.in.exotel.com', EXOTEL_CALLER_ID: '08000000000' },
  vonage: { VONAGE_APPLICATION_ID: '11111111-2222-4333-8444-555555555555', VONAGE_PRIVATE_KEY: PEM.replace(/\n/g, '\\n') },
  telnyx: { TELNYX_API_KEY: 'KEYsimulated0000000000000000000', TELNYX_CONNECTION_ID: '1234567890', TELNYX_FROM: '+15550000000' },
};

let svc: PhoneService | null = null;
const dirs: string[] = [];
afterEach(async () => {
  await svc?.close();
  svc = null;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function runCall(provider: 'exotel' | 'vonage' | 'telnyx', lines: string[], o: { overAgentTurn?: number; longTts?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sl-calls-'));
  dirs.push(dir);
  let port = 0;
  const sim = simulatedCarriers({
    localPort: () => port,
    script: lines.map((_, i) => ({ speakMs: 700, ...(o.overAgentTurn === i ? { overAgent: true } : {}) })),
    speedUp: 8,
    turnTimeoutMs: 8000,
    log: () => {},
  });
  const chain = simulatedChain();
  const stt = scriptedStt(lines, 20);
  const tts = o.longTts ? toneTts({ msPerWord: 250, maxMs: 6000, delayMs: 10 }) : toneTts({ delayMs: 10 });
  const logs: string[] = [];
  svc = await startPhoneService({
    env: { ...BASE, ...CARRIER_ENV[provider], PHONE_PROVIDER: provider },
    fetchImpl: sim.fetchImpl,
    chain,
    brain: templateBrain(),
    stt,
    tts,
    submitCall: null,
    transcriptDir: dir,
    discoverLoan: false,
    log: (l) => logs.push(l),
  });
  port = await svc.listen(0);
  const placed = await svc.call();
  expect(placed.status).toBe('placed');
  const result = await sim.results[0]!;
  await new Promise((r) => setTimeout(r, 200));
  svc.transcripts.close();
  const files = readdirSync(dir);
  const transcript = JSON.parse(readFileSync(join(dir, files[0]!), 'utf8')) as CallTranscript;
  return { result, chain, stt, tts, logs, transcript, requests: sim.requests };
}

describe.each(['exotel', 'vonage', 'telnyx'] as const)('%s: a full call through the streaming loop', (provider: ProviderName & ('exotel' | 'vonage' | 'telnyx')) => {
  it('opens with live loan facts, lands the rescue on spoken confirm, reads back the hash and hangs up', async () => {
    const { result, chain, tts, logs, transcript } = await runCall(provider, ['what are the bids', 'land it', 'confirm', 'goodbye']);
    expect(result.errors).toEqual([]);
    expect(result.audioFramesIn).toBeGreaterThan(4);
    expect(result.marksEchoed).toBeGreaterThan(0);
    // Opening, bids, read-back, done + hash, goodbye.
    expect(tts.spoken[0]).toMatch(/about to be liquidated/);
    expect(tts.spoken.some((t) => /Undercutter/.test(t))).toBe(true);
    expect(tts.spoken.some((t) => /hash ends in a b 1 2/.test(t))).toBe(true);
    // Exactly one execute, the accept, and only after "confirm".
    expect(chain.executed).toHaveLength(1);
    expect(chain.executed[0]!.type).toBe('execute');
    expect(result.closedBy).toBe('agent');

    // Transcript: every heard line, the action with its HashScan link, per-turn latency.
    expect(transcript.provider).toBe(provider);
    expect(transcript.mode).toBe('stream');
    expect(transcript.borrower).toBe('ending 3210');
    const heard = transcript.entries.filter((e) => e.kind === 'heard').map((e) => e.text);
    expect(heard).toEqual(['what are the bids', 'land it', 'confirm', 'goodbye']);
    const action = transcript.entries.find((e) => e.kind === 'action');
    expect(action?.hashscanUrl).toMatch(/^https:\/\/hashscan\.io\/testnet\/transaction\/0x/);
    expect(transcript.turns.length).toBeGreaterThanOrEqual(3);
    for (const t of transcript.turns) expect(t.totalMs).toBeGreaterThan(0);
    expect(logs.some((l) => /\[latency\] turn 1: stt \d+ ms, think \d+ ms, tts \d+ ms, total \d+ ms/.test(l))).toBe(true);
    expect(JSON.stringify(transcript)).not.toMatch(/9876543210/);
  }, 40_000);

  it('barge-in: speech over the agent clears the carrier buffer', async () => {
    const { result, transcript, logs } = await runCall(provider, ['how is my loan', 'what are the bids'], { overAgentTurn: 1, longTts: true });
    expect(result.clears).toBeGreaterThanOrEqual(1);
    expect(transcript.bargeIns).toBeGreaterThanOrEqual(1);
    expect(logs.some((l) => /barge-in/.test(l))).toBe(true);
  }, 40_000);
});

describe('carrier framing on the wire', () => {
  it('vonage gets exact 640-byte frames, exotel valid chunk sizes, telnyx 200 ms μ-law chunks', async () => {
    const v = await runCall('vonage', ['goodbye']);
    expect([...v.result.frameSizes]).toEqual([640]);
    await svc?.close();
    svc = null;
    const e = await runCall('exotel', ['goodbye']);
    for (const s of e.result.frameSizes) {
      expect(s % 320).toBe(0);
      expect(s).toBeGreaterThanOrEqual(3200);
    }
    await svc?.close();
    svc = null;
    const t = await runCall('telnyx', ['goodbye']);
    // 200 ms chunks; the tail is padded to a whole 20 ms frame.
    expect([...t.result.frameSizes].every((s) => s % 160 === 0 && s <= 1600)).toBe(true);
    expect(t.result.frameSizes.has(1600)).toBe(true);
  }, 60_000);

  it('refuses a media socket without the per-call token', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sl-calls-'));
    dirs.push(dir);
    svc = await startPhoneService({
      env: { ...BASE, ...CARRIER_ENV.exotel, PHONE_PROVIDER: 'exotel' },
      chain: simulatedChain(),
      brain: templateBrain(),
      stt: scriptedStt([]),
      tts: toneTts(),
      submitCall: null,
      transcriptDir: dir,
      discoverLoan: false,
      log: () => {},
    });
    const port = await svc.listen(0);
    const { WebSocket } = await import('ws');
    const status = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/exotel/media?loan=7&t=forged`);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('open', () => resolve(101));
      ws.on('error', () => {});
    });
    expect(status).toBe(403);
  });
});
