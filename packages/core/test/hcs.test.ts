/**
 * Tests for the HCS transport (task 6.11). No network: every mirror-node call
 * goes to an in-memory fetch.
 *
 * Requirements 4.6, 6.8 and 12.3.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ChunkAssembler,
  decodeHcsMessage,
  encodeHcsMessage,
  fetchMessages,
  hashscanTxUrl,
  isLateBid,
  MirrorNodeError,
  pollTopic,
  timestampToNanos,
  validateHcsMessage,
  CALL_EVENT_KINDS,
  looksLikePhoneNumber,
  type CallMessage,
  type DecisionMessage,
  type FetchLike,
  type HcsMessage,
  type LedgerMessage,
  type MaydayMessage,
  type MirrorTopicMessage,
  type ReceivedMessage,
  type SealedBidMessage,
} from '../src/hcs.js';

const TOPIC = '0.0.5005';
const BASE = 'https://testnet.mirrornode.hedera.com';
const PAYER = '0.0.4242';

const MAYDAY: MaydayMessage = {
  type: 'mayday',
  v: 1,
  roundId: '7',
  loanId: '3',
  endTime: 1_764_762_000,
  drandRound: 18_123_456,
  kind: 'rescue',
};
const BID: SealedBidMessage = {
  type: 'bid',
  v: 1,
  roundId: '7',
  bidder: '0x1111111111111111111111111111111111111111',
  ct: '-----BEGIN AGE ENCRYPTED FILE-----\nYWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IHRsb2Nr\n-----END AGE ENCRYPTED FILE-----\n',
};

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');

function record(seq: number, ts: string, message: string, extra: Partial<MirrorTopicMessage> = {}): MirrorTopicMessage {
  return { consensus_timestamp: ts, message, sequence_number: seq, topic_id: TOPIC, payer_account_id: PAYER, chunk_info: null, ...extra };
}

/** In-memory mirror node: maps exact URLs to JSON bodies and records every request. */
function fakeMirror(pages: Record<string, unknown>): { fetch: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchLike = async (url) => {
    calls.push(url);
    if (!(url in pages)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => pages[url] };
  };
  return { fetch, calls };
}

describe('fetchMessages pagination', () => {
  it('builds the gt: query and follows links.next until it is null', async () => {
    const first = `${BASE}/api/v1/topics/${TOPIC}/messages?order=asc&limit=100&timestamp=gt:1764761000.000000000`;
    const nextPath = `/api/v1/topics/${TOPIC}/messages?order=asc&limit=100&timestamp=gt:1764761001.000000000`;
    const { fetch, calls } = fakeMirror({
      [first]: { messages: [record(1, '1764761001.000000000', b64(encodeHcsMessage(MAYDAY)))], links: { next: nextPath } },
      [BASE + nextPath]: { messages: [record(2, '1764761002.000000000', b64(encodeHcsMessage(BID)))], links: { next: null } },
    });

    const result = await fetchMessages(TOPIC, '1764761000.000000000', { fetch });

    expect(calls).toEqual([first, BASE + nextPath]);
    expect(result.messages.map((m) => m.message)).toEqual([MAYDAY, BID]);
    expect(result.messages[1]).toMatchObject({
      consensusTimestamp: '1764761002.000000000',
      sequenceNumber: 2,
      hashscanUrl: `https://hashscan.io/testnet/topic/${TOPIC}/message/2`,
      payerAccountId: PAYER,
      chunks: 1,
    });
    expect(result.lastTimestamp).toBe('1764761002.000000000');
    expect(result.skipped).toEqual([]);
  });

  it('omits the timestamp filter when no cursor is given and rejects HTTP errors', async () => {
    const { fetch, calls } = fakeMirror({});
    await expect(fetchMessages(TOPIC, undefined, { fetch })).rejects.toBeInstanceOf(MirrorNodeError);
    expect(calls).toEqual([`${BASE}/api/v1/topics/${TOPIC}/messages?order=asc&limit=100`]);
  });

  it('does not follow links.next to another host', async () => {
    const first = `${BASE}/api/v1/topics/${TOPIC}/messages?order=asc&limit=100`;
    const { fetch, calls } = fakeMirror({
      [first]: { messages: [record(1, '1.000000000', b64(encodeHcsMessage(MAYDAY)))], links: { next: 'https://evil.example/api/v1/x' } },
    });
    const result = await fetchMessages(TOPIC, undefined, { fetch });
    expect(calls).toEqual([first]);
    expect(result.messages).toHaveLength(1);
  });
});

describe('chunk reassembly', () => {
  const big: DecisionMessage = {
    type: 'decision',
    v: 1,
    agent: '0.0.4242',
    roundId: '7',
    inputs: { hf: '1040000000000000000', vol: 0.62, undercut: true },
    feeBps: 85,
    rationale: 'x'.repeat(1000),
  };
  const bytes = Buffer.from(encodeHcsMessage(big), 'utf8');
  const parts = [0, 1, 2].map((i) => bytes.subarray(i * 400, i === 2 ? bytes.length : (i + 1) * 400).toString('base64'));
  const initial = { account_id: PAYER, nonce: 0, scheduled: false, transaction_valid_start: '1764761000.000000000' };
  const chunk = (n: number, seq: number, ts: string, payer = PAYER): MirrorTopicMessage =>
    record(seq, ts, parts[n - 1]!, { payer_account_id: payer, chunk_info: { initial_transaction_id: initial, number: n, total: 3 } });

  it('reassembles chunks that reach consensus out of order', () => {
    const asm = new ChunkAssembler(TOPIC);
    expect(asm.push(chunk(3, 10, '1764761001.000000003'))).toEqual([]);
    expect(asm.push(chunk(1, 11, '1764761001.000000005'))).toEqual([]);
    expect(asm.pendingGroups).toBe(1);
    const events = asm.push(chunk(2, 12, '1764761001.000000004'));
    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.kind).toBe('message');
    if (event.kind !== 'message') return;
    expect(event.message.message).toEqual(big);
    expect(event.message.chunks).toBe(3);
    // Sequence number of chunk 1; timestamp of the latest chunk to reach consensus.
    expect(event.message.sequenceNumber).toBe(11);
    expect(event.message.consensusTimestamp).toBe('1764761001.000000005');
    expect(asm.pendingGroups).toBe(0);
  });

  it('rejects a chunk injected by another payer and keeps waiting for the real one', () => {
    const asm = new ChunkAssembler(TOPIC);
    asm.push(chunk(1, 1, '1.000000001'));
    const forged = asm.push(chunk(2, 2, '1.000000002', '0.0.666'));
    expect(forged).toMatchObject([{ kind: 'skipped', skipped: { reason: 'BAD_CHUNK', sequenceNumber: 2 } }]);
    asm.push(chunk(2, 3, '1.000000003'));
    const done = asm.push(chunk(3, 4, '1.000000004'));
    expect(done).toMatchObject([{ kind: 'message', message: { message: big } }]);
  });

  it('completes a message whose chunks span two pages', async () => {
    const first = `${BASE}/api/v1/topics/${TOPIC}/messages?order=asc&limit=2`;
    const nextPath = `/api/v1/topics/${TOPIC}/messages?order=asc&limit=2&timestamp=gt:1.000000002`;
    const { fetch } = fakeMirror({
      [first]: { messages: [chunk(2, 1, '1.000000001'), chunk(1, 2, '1.000000002')], links: { next: nextPath } },
      [BASE + nextPath]: { messages: [chunk(3, 3, '1.000000003')], links: { next: null } },
    });
    const result = await fetchMessages(TOPIC, undefined, { fetch, limit: 2 });
    expect(result.messages.map((m) => m.message)).toEqual([big]);
    expect(result.pendingChunkGroups).toBe(0);
  });
});

describe('malformed records are skipped and reported, never thrown', () => {
  it('skips bad base64, bad JSON, bad UTF-8 and schema failures but keeps good messages', async () => {
    const first = `${BASE}/api/v1/topics/${TOPIC}/messages?order=asc&limit=100`;
    const { fetch } = fakeMirror({
      [first]: {
        messages: [
          record(1, '1.000000001', '!!not base64!!'),
          record(2, '1.000000002', b64('{"type":"bid",')),
          record(3, '1.000000003', Buffer.from([0xff, 0xfe, 0xfd]).toString('base64')),
          record(4, '1.000000004', b64(JSON.stringify({ ...BID, v: 2 }))),
          record(5, '1.000000005', b64(encodeHcsMessage(BID))),
          { consensus_timestamp: 'yesterday', message: 'e30=', sequence_number: 6 },
          'garbage',
        ],
        links: { next: null },
      },
    });

    const result = await fetchMessages(TOPIC, undefined, { fetch });

    expect(result.messages.map((m) => m.sequenceNumber)).toEqual([5]);
    expect(result.skipped.map((s) => [s.sequenceNumber, s.reason])).toEqual([
      [1, 'BAD_BASE64'],
      [2, 'BAD_JSON'],
      [3, 'BAD_UTF8'],
      [4, 'INVALID_MESSAGE'],
      [6, 'MALFORMED_RECORD'],
      [null, 'MALFORMED_RECORD'],
    ]);
    expect(result.skipped[0]!.hashscanUrl).toBe(`https://hashscan.io/testnet/topic/${TOPIC}/message/1`);
  });

  it('decodeHcsMessage returns an error instead of throwing', () => {
    expect(decodeHcsMessage('{oops')).toMatchObject({ ok: false });
    expect(decodeHcsMessage('')).toMatchObject({ ok: false });
  });
});

describe('isLateBid (Requirement 6.8)', () => {
  const END = 1_764_762_000;
  const at = (consensusTimestamp: string) => ({ consensusTimestamp });

  it('treats exactly endTime as on time and one nanosecond later as late', () => {
    expect(isLateBid(at('1764762000.000000000'), END)).toBe(false);
    expect(isLateBid(at('1764761999.999999999'), END)).toBe(false);
    expect(isLateBid(at('1764762000.000000001'), END)).toBe(true);
    expect(isLateBid(at('1764762000'), END)).toBe(false);
    expect(isLateBid(at('1764762000.5'), END)).toBe(true);
  });

  it('accepts bigint and string end times and stays exact where floats would round', () => {
    // 2^53 + 1 seconds: as a float this equals 2^53, so a float comparison would say "on time".
    expect(isLateBid(at('9007199254740993.000000000'), 9007199254740992n)).toBe(true);
    expect(isLateBid(at('9007199254740992.000000000'), '9007199254740992')).toBe(false);
  });

  it('fails closed on unparseable timestamps and throws on a bad end time', () => {
    expect(isLateBid(at('1764761000.0000000001'), END)).toBe(true);
    expect(isLateBid(at('-1.0'), END)).toBe(true);
    expect(isLateBid(at(''), END)).toBe(true);
    expect(() => isLateBid(at('1.0'), 1.5)).toThrow(RangeError);
    expect(() => isLateBid(at('1.0'), -1)).toThrow(RangeError);
  });

  it('matches exact bigint comparison for every timestamp near the boundary', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 12n }), fc.bigInt({ min: -2_000_000_000n, max: 2_000_000_000n }), (end, offset) => {
        const nanos = end * 1_000_000_000n + offset;
        fc.pre(nanos >= 0n);
        const ts = `${nanos / 1_000_000_000n}.${(nanos % 1_000_000_000n).toString().padStart(9, '0')}`;
        expect(timestampToNanos(ts)).toBe(nanos);
        expect(isLateBid(at(ts), end)).toBe(offset > 0n);
      }),
    );
  });
});

describe('validateHcsMessage', () => {
  const LEDGER: LedgerMessage = { type: 'ledger', v: 1, agent: '0.0.4242', action: 'rescue_fee', revenue: '1200000', costs: '35000', txRef: '0.0.4242@1764762000.000000001' };
  const DECISION: DecisionMessage = { type: 'decision', v: 1, agent: '0.0.4242', roundId: '7', inputs: { hf: 1.04 }, feeBps: null, rationale: 'skip' };

  it('accepts each valid message type', () => {
    for (const msg of [MAYDAY, BID, LEDGER, DECISION] as HcsMessage[]) {
      expect(validateHcsMessage(msg)).toEqual({ ok: true, message: msg });
    }
  });

  it.each([
    ['null', null],
    ['an array', [MAYDAY]],
    ['an unknown type', { ...MAYDAY, type: 'nope' }],
    ['version 2', { ...MAYDAY, v: 2 }],
    ['a missing field', { type: 'mayday', v: 1, roundId: '7', loanId: '3', endTime: 1, drandRound: 1 }],
    ['an extra field', { ...BID, extra: 1 }],
    ['a roundId with a leading zero', { ...MAYDAY, roundId: '07' }],
    ['a numeric roundId', { ...MAYDAY, roundId: 7 }],
    ['a roundId above uint256', { ...MAYDAY, roundId: (1n << 256n).toString() }],
    ['a fractional endTime', { ...MAYDAY, endTime: 1.5 }],
    ['drandRound 0', { ...MAYDAY, drandRound: 0 }],
    ['an unknown kind', { ...MAYDAY, kind: 'auction' }],
    ['a short bidder address', { ...BID, bidder: '0x1234' }],
    ['an empty ciphertext', { ...BID, ct: '' }],
    ['a non-string ciphertext', { ...BID, ct: 42 }],
    ['negative revenue', { ...LEDGER, revenue: '-5' }],
    ['a bad agent id', { ...LEDGER, agent: 'alice' }],
    ['feeBps over 10000', { ...DECISION, feeBps: 10_001 }],
    ['a fractional feeBps', { ...DECISION, feeBps: 1.5 }],
    ['a nested input', { ...DECISION, inputs: { a: { b: 1 } } }],
    ['an infinite input', { ...DECISION, inputs: { a: Infinity } }],
  ])('rejects %s without throwing', (_name, value) => {
    const result = validateHcsMessage(value);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
  });

  it('encodeHcsMessage throws on invalid input and emits compact canonical JSON', () => {
    expect(() => encodeHcsMessage({ ...MAYDAY, roundId: '-1' })).toThrow(TypeError);
    const shuffled = { kind: 'rescue', drandRound: 18_123_456, endTime: 1_764_762_000, loanId: '3', roundId: '7', v: 1, type: 'mayday' } as MaydayMessage;
    expect(encodeHcsMessage(shuffled)).toBe(
      '{"type":"mayday","v":1,"roundId":"7","loanId":"3","endTime":1764762000,"drandRound":18123456,"kind":"rescue"}',
    );
  });
});

describe('hashscanTxUrl', () => {
  it('converts SDK ids to the mirror form and passes mirror ids and timestamps through', () => {
    expect(hashscanTxUrl('0.0.4242@1764762000.000000001')).toBe('https://hashscan.io/testnet/transaction/0.0.4242-1764762000-000000001');
    expect(hashscanTxUrl('0.0.4242@1764762000.000000005?scheduled/2')).toBe('https://hashscan.io/testnet/transaction/0.0.4242-1764762000-000000005');
    // The SDK always pads nanos to 9 digits, so a short fraction is ambiguous and rejected.
    expect(() => hashscanTxUrl('0.0.4242@1764762000.5')).toThrow(TypeError);
    expect(hashscanTxUrl('0.0.4242-1764762000-000000001')).toBe('https://hashscan.io/testnet/transaction/0.0.4242-1764762000-000000001');
    expect(hashscanTxUrl('1764762000.000000001')).toBe('https://hashscan.io/testnet/transaction/1764762000.000000001');
    expect(() => hashscanTxUrl('not a tx')).toThrow(TypeError);
  });
});

describe('pollTopic', () => {
  it('delivers messages, backs off exponentially after errors, and stops on abort', async () => {
    const controller = new AbortController();
    const delivered: ReceivedMessage[] = [];
    const errors: { attempt: number; delayMs: number }[] = [];
    const calls: string[] = [];
    let n = 0;
    const fetch: FetchLike = async (url) => {
      calls.push(url);
      n += 1;
      if (n === 1 || n === 2) throw new Error('network down');
      if (n === 3) return { ok: true, status: 200, json: async () => ({ messages: [record(1, '5.000000000', b64(encodeHcsMessage(MAYDAY)))], links: { next: null } }) };
      if (n === 4) return { ok: true, status: 200, json: async () => ({ messages: [record(2, '6.000000000', b64(encodeHcsMessage(BID)))], links: { next: null } }) };
      controller.abort();
      return { ok: true, status: 200, json: async () => ({ messages: [], links: { next: null } }) };
    };

    await pollTopic(TOPIC, (m) => void delivered.push(m), {
      fetch,
      intervalMs: 1,
      signal: controller.signal,
      onError: (_e, info) => errors.push(info),
    });

    expect(delivered.map((m) => m.message)).toEqual([MAYDAY, BID]);
    expect(errors).toEqual([
      { attempt: 1, delayMs: 2 },
      { attempt: 2, delayMs: 4 },
    ]);
    // The cursor advances only after a successful page.
    expect(calls[2]).not.toContain('timestamp=');
    expect(calls[3]).toContain('timestamp=gt:5.000000000');
    expect(calls[4]).toContain('timestamp=gt:6.000000000');
  });
});

describe('encode then decode round-trip (fast-check)', () => {
  const decimal = fc.bigInt({ min: 0n, max: (1n << 256n) - 1n }).map(String);
  const address = fc.uint8Array({ minLength: 20, maxLength: 20 }).map((b) => `0x${Buffer.from(b).toString('hex')}`);
  const accountId = fc.nat({ max: 10_000_000 }).map((n) => `0.0.${n}`);
  const agent = fc.oneof(accountId, address);
  const kind = fc.constantFrom<'rescue' | 'liquidation'>('rescue', 'liquidation');

  const mayday: fc.Arbitrary<MaydayMessage> = fc.record({
    type: fc.constant('mayday' as const),
    v: fc.constant(1 as const),
    roundId: decimal,
    loanId: decimal,
    endTime: fc.nat(),
    drandRound: fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
    kind,
  });
  const bid: fc.Arbitrary<SealedBidMessage> = fc.record({
    type: fc.constant('bid' as const),
    v: fc.constant(1 as const),
    roundId: decimal,
    bidder: address,
    ct: fc.string({ minLength: 1, maxLength: 2000, unit: 'binary' }),
  });
  const ledger: fc.Arbitrary<LedgerMessage> = fc.record({
    type: fc.constant('ledger' as const),
    v: fc.constant(1 as const),
    agent,
    action: fc.string({ minLength: 1, maxLength: 64 }),
    revenue: decimal,
    costs: decimal,
    txRef: fc.string({ minLength: 1, maxLength: 200 }),
  });
  const inputValue = fc.oneof(
    fc.string({ maxLength: 256 }),
    fc.double({ noNaN: true, noDefaultInfinity: true }).map((x) => (Object.is(x, -0) ? 0 : x)),
    fc.boolean(),
    fc.constant(null),
  );
  const decision: fc.Arbitrary<DecisionMessage> = fc.record({
    type: fc.constant('decision' as const),
    v: fc.constant(1 as const),
    agent,
    roundId: decimal,
    inputs: fc.dictionary(fc.stringMatching(/^[A-Za-z0-9_.-]{1,64}$/), inputValue, { maxKeys: 32 }),
    feeBps: fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: null }),
    rationale: fc.string({ maxLength: 1000 }),
  });

  it.each([
    ['mayday', mayday],
    ['bid', bid],
    ['ledger', ledger],
    ['decision', decision],
  ] as [string, fc.Arbitrary<HcsMessage>][])('%s messages survive encode, base64 and decode unchanged', (_name, arb) => {
    fc.assert(
      fc.property(arb, (msg) => {
        const text = encodeHcsMessage(msg);
        expect(decodeHcsMessage(text)).toEqual({ ok: true, message: msg });
        const asm = new ChunkAssembler(TOPIC);
        const events = asm.push(record(1, '1.000000000', b64(text)));
        expect(events).toMatchObject([{ kind: 'message', message: { message: msg } }]);
      }),
    );
  });
});

describe('ledger payer and revenue flag (Requirement 18.6)', () => {
  const base = { type: 'ledger', v: 1, agent: '0.0.7001', action: 'rescue_quote_sale', revenue: '10', costs: '0', txRef: 'tx' };
  it('accepts payer and revenueKind, and reads the quote API flag alias as revenueKind', () => {
    const a = validateHcsMessage({ ...base, payer: '0.0.9999', revenueKind: 'external' });
    expect(a.ok && a.message).toMatchObject({ payer: '0.0.9999', revenueKind: 'external' });
    const b = validateHcsMessage({ ...base, payer: '0.0.9999', flag: 'builder_funded' });
    expect(b.ok && b.message).toEqual({ ...base, payer: '0.0.9999', revenueKind: 'builder_funded' });
  });
  it('rejects a bad payer, an unknown flag, or a flag that contradicts revenueKind', () => {
    expect(validateHcsMessage({ ...base, payer: 'nobody' }).ok).toBe(false);
    expect(validateHcsMessage({ ...base, flag: 'free' }).ok).toBe(false);
    expect(validateHcsMessage({ ...base, flag: 'external', revenueKind: 'builder_funded' }).ok).toBe(false);
  });
});

describe('call messages: Call_Events for the phone agent (task 19.2, Requirement 27.16)', () => {
  const base = {
    type: 'call' as const,
    v: 1 as const,
    callId: 'CA0123456789abcdef0123456789abcdef',
    loanId: '7',
    seq: 3,
    event: 'heard' as const,
    dir: 'outbound' as const,
    text: 'Land it.',
    intent: 'land_it',
    txId: null,
    at: 1796500000000,
  };

  it('accepts a well-formed Call_Event and keeps the canonical key order', () => {
    expect(validateHcsMessage(base)).toEqual({ ok: true, message: base });
    expect(encodeHcsMessage(base)).toBe(
      '{"type":"call","v":1,"callId":"CA0123456789abcdef0123456789abcdef","loanId":"7","seq":3,"event":"heard","dir":"outbound","text":"Land it.","intent":"land_it","txId":null,"at":1796500000000}',
    );
  });

  it.each([
    ['phone number with +', { text: 'calling +91 98765 43210 now' }],
    ['ten digits in a row', { text: 'my number is 9876543210' }],
    ['unknown event', { event: 'dialled' }],
    ['bad direction', { dir: 'sideways' }],
    ['bad call id', { callId: 'CA 123' }],
    ['text too long', { text: 'a'.repeat(601) }],
    ['bad intent', { intent: 'Land It' }],
    ['negative seq', { seq: -1 }],
    ['extra field', { from: '+1555' }],
  ])('rejects %s', (_name, patch) => {
    expect(validateHcsMessage({ ...base, ...patch }).ok).toBe(false);
  });

  it('allows the numbers a call actually says: HF, dollars, amounts, seconds', () => {
    const text = 'Your health factor is 1.03. The best fee is 2.1 percent, saving about $5,640. 0.05 tBTC, 24 seconds.';
    expect(looksLikePhoneNumber(text)).toBe(false);
    expect(validateHcsMessage({ ...base, event: 'said', intent: null, text }).ok).toBe(true);
  });

  const callMsg: fc.Arbitrary<CallMessage> = fc.record({
    type: fc.constant('call' as const),
    v: fc.constant(1 as const),
    callId: fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/),
    loanId: fc.bigInt({ min: 0n, max: (1n << 256n) - 1n }).map(String),
    seq: fc.nat(),
    event: fc.constantFrom(...CALL_EVENT_KINDS),
    dir: fc.constantFrom<'outbound' | 'inbound'>('outbound', 'inbound'),
    text: fc.string({ maxLength: 600 }).filter((t) => !looksLikePhoneNumber(t)),
    intent: fc.option(fc.stringMatching(/^[a-z_]{1,32}$/), { nil: null }),
    txId: fc.option(fc.string({ minLength: 1, maxLength: 200 }), { nil: null }),
    at: fc.nat(),
  });

  it('call messages survive encode, base64 and decode unchanged (fast-check)', () => {
    fc.assert(
      fc.property(callMsg, (msg) => {
        const text = encodeHcsMessage(msg);
        expect(decodeHcsMessage(text)).toEqual({ ok: true, message: msg });
        const asm = new ChunkAssembler(TOPIC);
        expect(asm.push(record(1, '1.000000000', b64(text)))).toMatchObject([{ kind: 'message', message: { message: msg } }]);
      }),
    );
  });
});
