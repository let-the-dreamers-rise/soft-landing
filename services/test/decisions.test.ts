import { describe, expect, it } from 'vitest';
import { fixtureChainClient, QUICKNET_FIXTURE_BEACON, validateSealedDecisionMessage, WAD, type SealedDecisionMessage } from '@soft-landing/core';
import { buildDecisionRecord, DecisionTooLateError, openDecisions, publishDecision } from '../src/agents/decisions.js';
import { decideFee } from '../src/agents/strategy.js';
import { DEFAULT_STRATEGIES } from '../src/agents/types.js';

const client = fixtureChainClient();
const inputs = { hf: (102n * WAD) / 100n, price: 60_000n * WAD, debt: 40_000n * WAD, maxFeeBps: 200, volatility: 0.5 };

describe('Decision_Topic (Requirements 25.3, 25.4, 25.9)', () => {
  it('seals to the bid round, posts before end time, and opens only after the beacon', async () => {
    const choice = await decideFee({ inputs, strategy: DEFAULT_STRATEGIES[1]! });
    const record = buildDecisionRecord({ roundId: 7n, agent: '0.0.5001', inputs, choice });
    const posted: SealedDecisionMessage[] = [];
    const r = await publishDecision({
      record,
      drandRound: QUICKNET_FIXTURE_BEACON.round,
      endTimeSec: 2_000,
      nowSec: () => 1_000,
      client,
      submit: async (m) => { posted.push(m); return { hashscanUrl: 'https://hashscan.io/testnet/topic/0.0.1/message/1', consensusTimestamp: '1000.0', sequenceNumber: 1 }; },
    });
    expect(posted).toHaveLength(1);
    expect(validateSealedDecisionMessage(posted[0]).ok).toBe(true);
    // The plaintext rationale is not visible in the posted ciphertext.
    expect(posted[0]!.ct).not.toContain(record.rationale.slice(0, 12));

    const [opened] = await openDecisions([{ message: r.message, hashscanUrl: r.hashscanUrl }], client);
    expect(opened!.status).toBe('open');
    if (opened!.status === 'open') expect(opened!.record).toEqual(record);
  });

  it('stays sealed while the drand round is unpublished', async () => {
    const record = buildDecisionRecord({ roundId: 8n, agent: '0.0.5001', inputs, choice: { decision: 'no_bid', source: 'deterministic', rationale: 'cap below floor' } });
    const future = QUICKNET_FIXTURE_BEACON.round + 10;
    const r = await publishDecision({ record, drandRound: future, endTimeSec: 10, nowSec: () => 1, client, submit: async () => ({ hashscanUrl: 'h', consensusTimestamp: '1.0', sequenceNumber: 2 }) });
    const [opened] = await openDecisions([{ message: r.message, hashscanUrl: 'h' }], client);
    expect(opened!.status).toBe('sealed');
  });

  it('refuses to post at or after the round end time', async () => {
    const record = buildDecisionRecord({ roundId: 9n, agent: '0.0.5001', inputs, choice: { decision: 'no_bid', source: 'deterministic', rationale: 'late' } });
    await expect(publishDecision({ record, drandRound: 5, endTimeSec: 10, nowSec: () => 10, client, submit: async () => { throw new Error('must not post'); } })).rejects.toBeInstanceOf(DecisionTooLateError);
  });

  it('marks an envelope whose record names another agent invalid', async () => {
    const record = buildDecisionRecord({ roundId: 7n, agent: '0.0.5001', inputs, choice: { decision: 'no_bid', source: 'deterministic', rationale: 'x' } });
    const r = await publishDecision({ record, drandRound: QUICKNET_FIXTURE_BEACON.round, endTimeSec: 10, nowSec: () => 1, client, submit: async () => ({ hashscanUrl: 'h', consensusTimestamp: '1.0', sequenceNumber: 3 }) });
    const [opened] = await openDecisions([{ message: { ...r.message, agent: '0.0.9999' }, hashscanUrl: 'h' }], client);
    expect(opened!.status).toBe('invalid');
  });
});
