import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  decodeDecisionRecord,
  encodeDecisionRecord,
  encodeDecisionRecordJson,
  MAX_RATIONALE_CHARS,
  toRationale,
  validateSealedDecisionMessage,
  type DecisionRecord,
} from '../src/decisionRecord.js';
import { decodeHcsMessage, encodeHcsMessage, type HcsMessage } from '../src/hcs.js';

const uint = fc.bigInt({ min: 0n, max: (1n << 256n) - 1n });
const rationale = fc
  .string({ maxLength: MAX_RATIONALE_CHARS })
  .map((s) => toRationale(s));

const inputs = fc.record({
  hf: uint,
  price: uint,
  debt: uint,
  maxFeeBps: fc.integer({ min: 0, max: 10_000 }),
});
const tokenCost = fc.record({
  inputTokens: fc.nat({ max: 1_000_000 }),
  outputTokens: fc.nat({ max: 1_000_000 }),
  costUsdMicros: fc.nat({ max: 1_000_000_000 }),
});

const bidRecord: fc.Arbitrary<DecisionRecord> = fc
  .record({
    roundId: uint,
    agent: fc.constantFrom('0.0.4242', '0x' + 'ab'.repeat(20)),
    inputs,
    feeBps: fc.integer({ min: 0, max: 10_000 }),
    source: fc.constantFrom('llm', 'llm_clamped', 'deterministic'),
    rationale,
    model: fc.option(fc.string({ minLength: 1, maxLength: 100 }), { nil: undefined }),
    tokenCost: fc.option(tokenCost, { nil: undefined }),
  })
  .map((r) => {
    const rec: DecisionRecord = { version: 1, roundId: r.roundId, agent: r.agent, inputs: r.inputs, decision: 'bid', feeBps: r.feeBps, source: r.source, rationale: r.rationale };
    if (r.model !== undefined) rec.model = r.model;
    if (r.tokenCost !== undefined) rec.tokenCost = r.tokenCost;
    return rec;
  });
const noBidRecord: fc.Arbitrary<DecisionRecord> = fc
  .record({ roundId: uint, inputs, rationale })
  .map((r) => ({ version: 1 as const, roundId: r.roundId, agent: '0.0.77', inputs: r.inputs, decision: 'no_bid' as const, source: 'deterministic' as const, rationale: r.rationale }));

describe('Decision_Record codec (Requirement 25.8)', () => {
  it('round-trips every valid record (property)', () => {
    fc.assert(
      fc.property(fc.oneof(bidRecord, noBidRecord), (record) => {
        const decoded = decodeDecisionRecord(encodeDecisionRecord(record));
        expect(decoded.ok).toBe(true);
        if (decoded.ok) expect(decoded.record).toEqual(record);
        // The JSON string form decodes to the same record.
        const viaJson = decodeDecisionRecord(encodeDecisionRecordJson(record));
        expect(viaJson.ok && viaJson.record).toEqual(record);
      }),
      { numRuns: 300 },
    );
  });

  it('rejects a bid without feeBps and a no_bid with feeBps', () => {
    const base = { version: 1, roundId: '1', agent: '0.0.5', inputs: { hf: '1', price: '1', debt: '1', maxFeeBps: 100 }, source: 'deterministic', rationale: 'x' };
    expect(decodeDecisionRecord(JSON.stringify({ ...base, decision: 'bid' })).ok).toBe(false);
    expect(decodeDecisionRecord(JSON.stringify({ ...base, decision: 'no_bid', feeBps: 5 })).ok).toBe(false);
    expect(decodeDecisionRecord(JSON.stringify({ ...base, decision: 'bid', feeBps: 5 })).ok).toBe(true);
  });

  it('never throws on arbitrary bytes', () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 200 }), (bytes) => { decodeDecisionRecord(bytes); }));
  });
});

describe('validateSealedDecisionMessage', () => {
  it('rejects non-ciphertext', () => {
    const r = validateSealedDecisionMessage({ type: 'sealed_decision', v: 1, roundId: '1', agent: '0.0.5', drandRound: 3, ct: 'not-age' });
    expect(r.ok).toBe(false);
  });
});

describe('Agent_Ledger, identity and fleet messages on HCS', () => {
  const ledger: HcsMessage = { type: 'ledger', v: 1, agent: '0.0.4242', action: 'rescue_fee', revenue: '100', costs: '0', txRef: 'x', payer: '0.0.999', revenueKind: 'external' };
  it('round-trips ledger payer and revenueKind', () => {
    const r = decodeHcsMessage(encodeHcsMessage(ledger));
    expect(r).toEqual({ ok: true, message: ledger });
  });
  it('rejects a bad revenueKind', () => {
    expect(decodeHcsMessage(JSON.stringify({ ...ledger, revenueKind: 'maybe' })).ok).toBe(false);
  });
  it('round-trips agent_identity and fleet_event', () => {
    const id: HcsMessage = { type: 'agent_identity', v: 1, uaid: 'uaid:aid:abc;uid=0', agent: '0.0.5', role: 'rescuer', ens: 'a.rescuers.x.eth', endpoint: '' };
    const ev: HcsMessage = { type: 'fleet_event', v: 1, event: 'prune', ens: 'a.rescuers.x.eth', agent: '0.0.5', netProfit: '-120', strategy: 'patient', txRef: '0xabc' };
    expect(decodeHcsMessage(encodeHcsMessage(id))).toEqual({ ok: true, message: id });
    expect(decodeHcsMessage(encodeHcsMessage(ev))).toEqual({ ok: true, message: ev });
    expect(decodeHcsMessage(JSON.stringify({ ...ev, netProfit: '-0' })).ok).toBe(false);
  });
});
