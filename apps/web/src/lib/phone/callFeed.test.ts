import type { CallMessage } from '@soft-landing/core';
import { describe, expect, it } from 'vitest';
import { applyCallMessage, applyStreamFrame, EMPTY_FEED, formatDuration, latestCall, txLink, type CallFeed } from './callFeed';

const msg = (seq: number, event: CallMessage['event'], over: Partial<CallMessage> = {}): CallMessage => ({
  type: 'call',
  v: 1,
  callId: 'CA1',
  loanId: '7',
  seq,
  event,
  dir: 'outbound',
  text: `${event} ${seq}`,
  intent: null,
  txId: null,
  at: 1_000 + seq * 1000,
  ...over,
});

function fold(...ms: CallMessage[]): CallFeed {
  return ms.reduce<CallFeed>((f, m) => applyCallMessage(f, m), EMPTY_FEED);
}

describe('call feed (task 19.9, Req 27.17)', () => {
  it('orders the transcript and tracks status from dialing to ended', () => {
    expect(latestCall(fold(msg(0, 'placed')), '7')?.status).toBe('dialing');
    expect(latestCall(fold(msg(0, 'placed'), msg(1, 'ringing')), '7')?.status).toBe('ringing');
    const live = fold(msg(2, 'answered'), msg(0, 'placed'), msg(1, 'ringing'), msg(3, 'said'));
    const view = latestCall(live, '7')!;
    expect(view.status).toBe('live');
    expect(view.items.map((i) => i.message.seq)).toEqual([0, 1, 2, 3]);
    expect(latestCall(applyCallMessage(live, msg(4, 'ended')), '7')?.status).toBe('ended');
  });

  it('merges the same event from SSE and from HCS, keeping the HashScan link', () => {
    let f = applyStreamFrame(EMPTY_FEED, JSON.stringify({ kind: 'event', message: msg(0, 'answered') }));
    f = applyCallMessage(f, msg(0, 'answered'), 'https://hashscan.io/testnet/topic/0.0.9/message/1');
    f = applyStreamFrame(f, JSON.stringify({ kind: 'event', message: msg(0, 'answered') }));
    expect(f.size).toBe(1);
    expect([...f.values()][0]!.hcsUrl).toBe('https://hashscan.io/testnet/topic/0.0.9/message/1');
  });

  it('attaches the HCS link from an SSE hcs frame, and ignores malformed or foreign frames', () => {
    let f = applyStreamFrame(EMPTY_FEED, JSON.stringify({ kind: 'event', message: msg(0, 'heard', { intent: 'land_it' }) }));
    f = applyStreamFrame(f, JSON.stringify({ kind: 'hcs', callId: 'CA1', seq: 0, hashscanUrl: 'https://hashscan.io/testnet/topic/0.0.9/message/4', sequenceNumber: 4 }));
    expect([...f.values()][0]!.hcsUrl).toContain('/message/4');
    expect(applyStreamFrame(f, '{')).toBe(f);
    expect(applyStreamFrame(f, JSON.stringify({ kind: 'event', message: { ...msg(1, 'said'), text: 'call +919876543210' } }))).toBe(f);
    expect(applyStreamFrame(f, JSON.stringify({ kind: 'hcs', callId: 'CA1', seq: 0, hashscanUrl: 'https://evil.example/x' }))).toBe(f);
  });

  it('shows the most recent call for the loan and picks up the recording', () => {
    const f = fold(
      msg(0, 'placed', { callId: 'OLD', at: 10 }),
      msg(0, 'placed', { callId: 'CA2', at: 5_000 }),
      msg(1, 'recording', { callId: 'CA2', txId: 'RE1', text: 'Recorded with Twilio call recording, 74 seconds.', at: 9_000 }),
      msg(0, 'placed', { callId: 'OTHER', loanId: '8', at: 99_000 }),
    );
    const v = latestCall(f, '7')!;
    expect(v.callId).toBe('CA2');
    expect(v.recording).toEqual({ sid: 'RE1', text: 'Recorded with Twilio call recording, 74 seconds.' });
    expect(latestCall(f, null)!.callId).toBe('OTHER');
    expect(latestCall(EMPTY_FEED, '7')).toBeNull();
  });

  it('formats durations and transaction links', () => {
    expect(formatDuration(67_000)).toBe('1:07');
    expect(txLink(`0x${'ab'.repeat(32)}`)).toBe(`https://hashscan.io/testnet/transaction/0x${'ab'.repeat(32)}`);
    expect(txLink('0.0.5@1796500000.123456789')).toBe('https://hashscan.io/testnet/transaction/0.0.5-1796500000-123456789');
    expect(txLink('RE123')).toBeNull();
  });
});
