import {
  commitment,
  encodeBid,
  encodeHcsMessage,
  fetchMessages,
  fixtureChainClient,
  QUICKNET_FIXTURE_BEACON,
  roundTimeSec,
  sealBid,
  type Bid,
  type ReceivedMessage,
} from '@soft-landing/core';
import { describe, expect, it } from 'vitest';
import { applyMessage, EMPTY_STREAM, latestMaydayForLoan, resolveBid, type BidRecord, type ResolveContext } from './bidStream';
import type { RoundView } from './poolReader';

const client = fixtureChainClient();
const DRAND_ROUND = QUICKNET_FIXTURE_BEACON.round;
const END = roundTimeSec(DRAND_ROUND);
const BIDDER = '0x00000000000000000000000000000000000000a1' as const;
const OTHER = '0x00000000000000000000000000000000000000b2' as const;
const SALT = `0x${'11'.repeat(32)}` as const;

function bid(over: Partial<Bid> = {}): Bid {
  return { kind: 'rescue', roundId: 7n, bidder: BIDDER, bps: 45, salt: SALT, ...over };
}

async function record(b: Bid, over: Partial<BidRecord> = {}): Promise<BidRecord> {
  return {
    roundId: b.roundId.toString(),
    bidder: b.bidder,
    ciphertext: await sealBid(encodeBid(b), DRAND_ROUND, client),
    sequenceNumber: 3,
    consensusTimestamp: `${END - 4}.000000000`,
    hashscanUrl: 'https://hashscan.io/testnet/topic/0.0.5005/message/3',
    payerAccountId: '0.0.5101',
    ...over,
  };
}

function round(over: Partial<RoundView> = {}): RoundView {
  return {
    id: '7',
    phase: 'revealing',
    kind: 'rescue',
    endTime: END,
    revealEnd: END + 60,
    consentEnd: END + 90,
    drandRound: DRAND_ROUND,
    targetHf: 125n * 10n ** 16n,
    bidCount: 1,
    commitments: { [BIDDER]: commitment(bid()) },
    winner: null,
    ...over,
  };
}

const ctx = (over: Partial<ResolveContext> = {}): ResolveContext => ({
  client,
  round: round(),
  endTimeSec: END,
  nowMs: (END + 1) * 1000,
  ...over,
});

describe('resolveBid', () => {
  it('stays sealed (no decrypt) before the round ends', async () => {
    const rec = await record(bid());
    const view = await resolveBid(rec, ctx({ nowMs: (END - 5) * 1000 }));
    expect(view.state).toBe('sealed');
    expect(view.feeBps).toBeUndefined();
    expect(view.ciphertext).toBe(rec.ciphertext);
  });

  it('stays sealed when drand has not published the round yet (Peek fails)', async () => {
    const early = fixtureChainClient([]);
    const view = await resolveBid(await record(bid()), ctx({ client: early }));
    expect(view.state).toBe('sealed');
  });

  it('decrypts after the end and shows the fee', async () => {
    const view = await resolveBid(await record(bid()), ctx());
    expect(view).toMatchObject({ state: 'revealed', feeBps: 45, agentAccount: '0.0.5101', sequenceNumber: 3 });
  });

  it('marks the winner and the outbid bids', async () => {
    const won = await resolveBid(await record(bid()), ctx({ round: round({ winner: { bidder: BIDDER, feeBps: 45 } }) }));
    expect(won.state).toBe('won');
    const lost = await resolveBid(await record(bid()), ctx({ round: round({ winner: { bidder: OTHER, feeBps: 30 } }) }));
    expect(lost.state).toBe('lost');
  });

  it('rejects a bid that does not match its commitment, with the reason', async () => {
    const view = await resolveBid(await record(bid({ bps: 10 })), ctx());
    expect(view.state).toBe('invalid');
    expect(view.invalidReason).toMatch(/Commitment mismatch/);
  });

  it('rejects a bid with no on-chain commitment', async () => {
    const view = await resolveBid(await record(bid()), ctx({ round: round({ commitments: {} }) }));
    expect(view).toMatchObject({ state: 'invalid', invalidReason: 'No on-chain commitment for this bidder' });
  });

  it('rejects a bid posted after the round ended', async () => {
    const late = await record(bid(), { consensusTimestamp: `${END + 2}.000000000` });
    expect((await resolveBid(late, ctx())).invalidReason).toBe('Posted after the round ended');
  });

  it('rejects a payload for another round or bidder', async () => {
    const wrongRound = await record(bid({ roundId: 9n }), { roundId: '7' });
    expect((await resolveBid(wrongRound, ctx())).invalidReason).toMatch(/different round/);
    const wrongBidder = await record(bid({ bidder: OTHER }), { bidder: BIDDER });
    expect((await resolveBid(wrongBidder, ctx())).invalidReason).toMatch(/Bidder in the payload/);
  });

  it('rejects ciphertext that is not a sealed bid', async () => {
    const junk = await record(bid(), { ciphertext: 'AAAA' });
    expect((await resolveBid(junk, ctx())).state).toBe('invalid');
  });
});

function received(seq: number, message: ReceivedMessage['message']): ReceivedMessage {
  return {
    topicId: '0.0.5005',
    message,
    consensusTimestamp: `${END - 30 + seq}.000000000`,
    sequenceNumber: seq,
    hashscanUrl: `https://hashscan.io/testnet/topic/0.0.5005/message/${seq}`,
    payerAccountId: '0.0.5101',
    chunks: 1,
  };
}

describe('applyMessage', () => {
  const mayday = received(1, { type: 'mayday', v: 1, roundId: '7', loanId: '3', endTime: END, drandRound: DRAND_ROUND, kind: 'rescue' });
  const bidMsg = received(2, { type: 'bid', v: 1, roundId: '7', bidder: BIDDER, ct: 'ct-1' });

  it('collects maydays and groups bids by round', () => {
    let s = applyMessage(EMPTY_STREAM, mayday);
    s = applyMessage(s, bidMsg);
    expect(latestMaydayForLoan(s, '3')?.call).toMatchObject({ id: '1', roundId: '7', endTime: END });
    expect(latestMaydayForLoan(s, '4')).toBeNull();
    expect(s.bids.get('7')?.map((b) => b.ciphertext)).toEqual(['ct-1']);
  });

  it('ignores duplicates and does not mutate earlier state', () => {
    const once = applyMessage(EMPTY_STREAM, bidMsg);
    const twice = applyMessage(once, bidMsg);
    expect(twice).toBe(once);
    expect(EMPTY_STREAM.bids.size).toBe(0);
  });

  it('ignores ledger messages but remembers their sequence number', () => {
    const ledger = received(5, { type: 'ledger', v: 1, agent: 'a', action: 'x', revenue: '1', costs: '0', txRef: 't' });
    const s = applyMessage(EMPTY_STREAM, ledger);
    expect(s.bids.size + s.maydays.size).toBe(0);
    expect(s.seen.has(5)).toBe(true);
  });

  it('latestMaydayForLoan picks the highest sequence number', () => {
    const later = received(9, { type: 'mayday', v: 1, roundId: '8', loanId: '3', endTime: END + 100, drandRound: 1, kind: 'rescue' });
    const s = applyMessage(applyMessage(EMPTY_STREAM, mayday), later);
    expect(latestMaydayForLoan(s, '3')?.call.roundId).toBe('8');
  });
});

describe('mirror node feed into the stream', () => {
  it('turns mirror REST pages into stream state', async () => {
    const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
    const pageBody = {
      messages: [
        {
          consensus_timestamp: `${END - 20}.000000001`,
          sequence_number: 1,
          payer_account_id: '0.0.5101',
          message: b64(encodeHcsMessage({ type: 'mayday', v: 1, roundId: '7', loanId: '3', endTime: END, drandRound: DRAND_ROUND, kind: 'rescue' })),
        },
        {
          consensus_timestamp: `${END - 10}.000000001`,
          sequence_number: 2,
          payer_account_id: '0.0.5102',
          message: b64(encodeHcsMessage({ type: 'bid', v: 1, roundId: '7', bidder: BIDDER, ct: 'ct-x' })),
        },
        { consensus_timestamp: `${END - 9}.000000001`, sequence_number: 3, message: b64('not json') },
      ],
      links: { next: null },
    };
    const { messages, skipped } = await fetchMessages('0.0.5005', undefined, {
      fetch: async () => ({ ok: true, status: 200, json: async () => pageBody }),
    });
    expect(skipped).toHaveLength(1);
    const state = messages.reduce(applyMessage, EMPTY_STREAM);
    expect(latestMaydayForLoan(state, '3')).not.toBeNull();
    expect(state.bids.get('7')?.[0]).toMatchObject({ bidder: BIDDER, payerAccountId: '0.0.5102', sequenceNumber: 2 });
  });
});
