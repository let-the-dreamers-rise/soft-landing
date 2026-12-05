import { describe, expect, it } from 'vitest';
import { appendFrame, durationMs, frameAt, parseRecording, type RecordedFrame, type Recording } from './recording';

const f = (t: number, over: Partial<RecordedFrame> = {}): RecordedFrame => ({
  t,
  hf: 1.3,
  price: 60000,
  simulated: true,
  crash: false,
  phase: 'none',
  endT: null,
  bids: [],
  ...over,
});

const bid = {
  id: '3',
  agentName: '0xa1',
  ciphertext: 'AAAA',
  hashscanUrl: 'https://hashscan.io/testnet/topic/0.0.5/message/3',
  state: 'sealed' as const,
};

const rec = (frames: RecordedFrame[]): Recording => ({
  v: 1,
  recordedAt: '2026-12-05T10:00:00.000Z',
  network: 'hedera-testnet',
  loanId: '7',
  roundId: '3',
  bidTopicId: '0.0.5',
  drandRound: 100,
  frames,
  settlement: { txHash: '0xab', url: 'https://hashscan.io/testnet/transaction/0xab', savedTusd: 1234.5 },
});

describe('recording', () => {
  it('appends only frames that change something', () => {
    let frames = appendFrame([], f(0));
    frames = appendFrame(frames, f(500));
    expect(frames).toHaveLength(1);
    frames = appendFrame(frames, f(1000, { hf: 1.1 }));
    frames = appendFrame(frames, f(1500, { hf: 1.1, bids: [bid] }));
    expect(frames.map((x) => x.t)).toEqual([0, 1000, 1500]);
    expect(appendFrame(frames, f(10, { hf: 2 }))).toHaveLength(3); // out of order is dropped
  });

  it('finds the frame showing at a time', () => {
    const r = rec([f(0), f(1000, { hf: 1.1 }), f(3000, { hf: 1.03 })]);
    expect(frameAt(r, -5)?.t).toBe(0);
    expect(frameAt(r, 999)?.t).toBe(0);
    expect(frameAt(r, 1000)?.hf).toBe(1.1);
    expect(frameAt(r, 2999)?.hf).toBe(1.1);
    expect(frameAt(r, 99999)?.hf).toBe(1.03);
    expect(durationMs(r)).toBe(3000);
  });

  it('accepts a valid file and rejects tampered or non-testnet ones', () => {
    const good = rec([f(0), f(10, { bids: [bid] })]);
    expect(parseRecording(JSON.parse(JSON.stringify(good)))).not.toBeNull();
    expect(parseRecording({ ...good, network: 'mainnet' })).toBeNull();
    expect(parseRecording({ ...good, frames: [] })).toBeNull();
    expect(parseRecording({ ...good, frames: [f(10), f(5)] })).toBeNull();
    expect(parseRecording({ ...good, frames: [f(0, { bids: [{ ...bid, hashscanUrl: 'https://evil.example/x' }] })] })).toBeNull();
    expect(parseRecording({ ...good, settlement: { txHash: '0x', url: 'https://hashscan.io/mainnet/transaction/0x', savedTusd: 1 } })).toBeNull();
    expect(parseRecording(null)).toBeNull();
  });
});
