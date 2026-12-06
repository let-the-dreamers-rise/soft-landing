import type { CallMessage } from '@soft-landing/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyCallMessage, EMPTY_FEED, latestCall, type CallFeed } from '@/lib/phone/callFeed';
import { crashNotice } from './JudgePanel';
import { PhoneCallPanel, RECORDING_LABEL } from './PhoneCallPanel';

const TX = `0x${'ab'.repeat(32)}`;
const m = (seq: number, event: CallMessage['event'], text: string, over: Partial<CallMessage> = {}): CallMessage => ({
  type: 'call',
  v: 1,
  callId: 'CA1',
  loanId: '7',
  seq,
  event,
  dir: 'outbound',
  text,
  intent: null,
  txId: null,
  at: 1_000 + seq * 1000,
  ...over,
});

function feed(): CallFeed {
  return [
    m(0, 'placed', "Calling the borrower's phone ending 0000 (judge crashed the loan)."),
    m(1, 'answered', "Call connected (outbound) with the borrower's phone ending 0000."),
    m(2, 'said', "Hi, it's your Soft Landing agent. Your loan is about to be liquidated: its health factor is 1.03."),
    m(3, 'heard', 'Land it.', { intent: 'land_it' }),
    m(4, 'action', 'Done on Hedera testnet: accept the winning rescue.', { txId: TX, intent: 'land_it' }),
    m(5, 'recording', 'Recorded with Twilio call recording, 74 seconds.', { txId: 'RE0123' }),
  ].reduce<CallFeed>((f, x, i) => applyCallMessage(f, x, i === 3 ? 'https://hashscan.io/testnet/topic/0.0.9/message/4' : null), EMPTY_FEED);
}

describe('phone call panel (Req 27.17, 27.18)', () => {
  it('shows the live transcript with who said what, the intent, the HashScan tx link and the HCS link', () => {
    const html = renderToStaticMarkup(<PhoneCallPanel call={latestCall(feed(), '7')} sources={['HCS']} error={null} callTopicId="0.0.9" phoneLoan />);
    expect(html).toContain('Borrower');
    expect(html).toContain('Agent');
    expect(html).toContain('Land it.');
    expect(html).toContain('command: land it');
    expect(html).toContain(`https://hashscan.io/testnet/transaction/${TX}`);
    expect(html).toContain('https://hashscan.io/testnet/topic/0.0.9/message/4');
    expect(html).toContain('On the call');
    expect(html).toContain('Call_Topic 0.0.9');
  });

  it('labels the recording', () => {
    const html = renderToStaticMarkup(<PhoneCallPanel call={latestCall(feed(), '7')} sources={['HCS']} error={null} callTopicId={null} phoneLoan={false} />);
    expect(html).toContain(RECORDING_LABEL);
    expect(html).toContain('RE0123');
  });

  it('explains itself honestly before any call', () => {
    const html = renderToStaticMarkup(<PhoneCallPanel call={null} sources={[]} error={null} callTopicId={null} phoneLoan />);
    expect(html).toContain('Crash this loan and your agent rings your phone.');
    expect(html).toContain('No call source configured');
    expect(html).toContain(RECORDING_LABEL);
  });

  it('the crash notice says what the phone is doing', () => {
    expect(crashNotice({ status: 'placed' })).toContain('Your phone is ringing: the Twilio trial message plays first');
    expect(crashNotice({ status: 'skipped', reason: 'call_active' })).toContain('already on a call');
    expect(crashNotice({ status: 'unreachable' })).toContain('could not be reached');
    expect(crashNotice(undefined)).toContain('your agent will call');
  });
});
