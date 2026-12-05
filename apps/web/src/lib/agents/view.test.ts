import { describe, expect, it } from 'vitest';
import type { AgentProfile, ReceivedMessage, SealedDecisionMessage } from '@soft-landing/core';
import { agentIndex, decisionInputRows, displayName, formatUsdMicros, groupByRound, identityLink, readEconomyConfig } from './view';

const agent: AgentProfile = {
  name: 'patient', role: 'rescuer', accountId: '0.0.5002', evmAddress: '0xAbCdEf0000000000000000000000000000000001', ensName: 'patient.rescuers.softlanding.eth',
  strategy: { id: 'patient', description: 'd', bounds: { minBps: 60, maxBps: 300 }, baseBps: 90, volatilityBps: 60, urgencyBps: 40 }, endpoint: '',
};

const msg = (agentId: string, round: string, ts: string, seq: number): ReceivedMessage<SealedDecisionMessage> => ({
  topicId: '0.0.9', message: { type: 'sealed_decision', v: 1, roundId: round, agent: agentId, drandRound: 100, ct: 'x' }, consensusTimestamp: ts, sequenceNumber: seq, hashscanUrl: `h${seq}`, payerAccountId: null, chunks: 1,
});

describe('agent views', () => {
  it('reads config and rejects malformed ids', () => {
    expect(readEconomyConfig({ NEXT_PUBLIC_LEDGER_TOPIC_ID: '0.0.12', NEXT_PUBLIC_DECISION_TOPIC_ID: 'oops', NEXT_PUBLIC_ENS_ROOT: 'SoftLanding.eth' })).toMatchObject({ ledgerTopic: '0.0.12', decisionTopic: '', ensRoot: 'softlanding.eth', identityRegistry: '' });
  });
  it('formats micro-USD', () => {
    expect(formatUsdMicros(1_234_560n)).toBe('$1.23');
    expect(formatUsdMicros(-500n)).toBe('−$0.0005');
    expect(formatUsdMicros(2_000_000n, { sign: true })).toBe('+$2.00');
    expect(formatUsdMicros(0n)).toBe('$0.00');
  });
  it('shows ENS names for accounts and EVM addresses', () => {
    const idx = agentIndex([agent]);
    expect(displayName('0.0.5002', idx)).toBe('patient.rescuers.softlanding.eth');
    expect(displayName('0xabcdef0000000000000000000000000000000001', idx)).toBe('patient.rescuers.softlanding.eth');
    expect(displayName('0x1111111111111111111111111111111111111111', idx)).toBe('0x1111…1111');
  });
  it('groups decisions by round, newest first, one per agent', () => {
    const g = groupByRound([msg('0.0.1', '1', '10.0', 1), msg('0.0.1', '1', '11.0', 2), msg('0.0.2', '1', '12.0', 3), msg('0.0.1', '2', '20.0', 4)]);
    expect(g.map((r) => [r.roundId, r.items.map((i) => i.sequenceNumber)])).toEqual([['2', [4]], ['1', [1, 3]]]);
  });
  it('labels the simulated price and missing paid data', () => {
    const rows = decisionInputRows({ version: 1, roundId: 1n, agent: '0.0.1', inputs: { hf: 10n ** 18n, price: 60_000n * 10n ** 18n, debt: 10n ** 18n, maxFeeBps: 200 }, decision: 'no_bid', source: 'deterministic', rationale: '' });
    expect(rows.find((r) => r.label.includes('simulated'))?.value).toBe('$60,000');
    expect(rows.at(-1)?.value).toBe('not bought');
  });
  it('links the Agent_Identity on HashScan', () => {
    expect(identityLink(undefined, '')).toBeNull();
    expect(identityLink({ identity: { registry: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432', chainId: 296, agentId: '3' } } as never, '')).toEqual({ url: 'https://hashscan.io/testnet/contract/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432', label: 'ERC-8004 agent #3' });
  });
});
