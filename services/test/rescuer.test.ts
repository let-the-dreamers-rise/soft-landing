import { describe, expect, it } from 'vitest';
import { fixtureChainClient, openDecisionRecord, QUICKNET_FIXTURE_BEACON, WAD, type SealedDecisionMessage } from '@soft-landing/core';
import { payForInference, usdMicrosToTinybars } from '../src/agents/inference.js';
import { runRescuerRound } from '../src/agents/rescuer.js';
import type { LedgerEntryInput } from '../src/agents/ledger.js';
import { DEFAULT_STRATEGIES, type AgentProfile } from '../src/agents/types.js';

const agent: AgentProfile = { name: 'volatility-hunter', role: 'rescuer', accountId: '0.0.5003', ensName: 'volatility-hunter.rescuers.softlanding.eth', strategy: DEFAULT_STRATEGIES[2]!, endpoint: '' };
const client = fixtureChainClient();

describe('inference payment (Requirement 18.5)', () => {
  it('converts micro-USD to tinybars rounding up', () => {
    expect(usdMicrosToTinybars(50_000, 50_000n)).toBe(100_000_000n); // $0.05 at $0.05/HBAR = 1 HBAR
    expect(usdMicrosToTinybars(1, 50_000n)).toBe(2_000n);
    expect(usdMicrosToTinybars(0, 50_000n)).toBe(0n);
  });
  it('skips payment when no LLM was called', async () => {
    expect(await payForInference({ agent: '0.0.1', desk: '0.0.2', tokenCost: undefined, hbarUsdMicros: 1n, roundId: 1n, transfer: async () => { throw new Error('no'); } })).toBeNull();
  });
});

describe('runRescuerRound', () => {
  it('buys data, decides with the LLM, pays for inference, posts a sealed decision, then bids', async () => {
    const ledger: LedgerEntryInput[] = [];
    const transfers: [string, bigint][] = [];
    const posted: SealedDecisionMessage[] = [];
    const bids: number[] = [];
    const out = await runRescuerRound(
      agent,
      { roundId: 12n, drandRound: QUICKNET_FIXTURE_BEACON.round, endTimeSec: 100, inputs: { hf: (102n * WAD) / 100n, price: 60_000n * WAD, debt: 1_000n * WAD, maxFeeBps: 200 } },
      {
        buyVolatility: async () => ({ data: { pair: 'BTC-USD', annualisedVolatility: 0.8, hours: 24, source: 's', asOf: 'now' }, transaction: 'tx-data', amountTinybars: 1_000_000n, ledger: { agent: agent.accountId, action: 'data_purchase', costs: 500n, txRef: 'tx-data' } }),
        llm: async (prompt) => {
          expect(prompt.user).toContain('80%');
          return { text: '{"action":"bid","fee_bps":140,"rationale":"volatile"}', model: 'claude-test', tokenCost: { inputTokens: 300, outputTokens: 40, costUsdMicros: 400 } };
        },
        transfer: async (to, tinybars) => { transfers.push([to, tinybars]); return '0.0.5003@1.1'; },
        inferenceDesk: '0.0.7002',
        hbarUsdMicros: 50_000n,
        postLedger: async (e) => { ledger.push(e); },
        postDecision: async (m) => { posted.push(m); return { hashscanUrl: 'https://hashscan.io/testnet/topic/0.0.3/message/9', consensusTimestamp: '50.0', sequenceNumber: 9 }; },
        placeBid: async (fee) => { bids.push(fee); },
        nowSec: () => 50,
        drandClient: client,
      },
    );
    expect(out.errors).toEqual([]);
    expect(out.choice).toMatchObject({ decision: 'bid', feeBps: 140, source: 'llm' });
    expect(ledger.map((e) => e.action)).toEqual(['data_purchase', 'llm_inference']);
    expect(transfers).toEqual([['0.0.7002', 800_000n]]);
    expect(bids).toEqual([140]);
    const record = await openDecisionRecord(posted[0]!, client);
    expect(record).toMatchObject({ roundId: 12n, feeBps: 140, source: 'llm', model: 'claude-test', inputs: { volatility: 0.8 } });
  });

  it('still decides and posts when the data purchase fails', async () => {
    const posted: SealedDecisionMessage[] = [];
    const out = await runRescuerRound(
      agent,
      { roundId: 13n, drandRound: QUICKNET_FIXTURE_BEACON.round, endTimeSec: 100, inputs: { hf: WAD, price: WAD, debt: WAD, maxFeeBps: 200 } },
      {
        buyVolatility: async () => { throw new Error('facilitator down'); },
        transfer: async () => 'x', inferenceDesk: '0.0.7002', hbarUsdMicros: 50_000n,
        postLedger: async () => {}, postDecision: async (m) => { posted.push(m); return { hashscanUrl: 'h', consensusTimestamp: '1.0', sequenceNumber: 1 }; },
        nowSec: () => 1, drandClient: client,
      },
    );
    expect(out.errors).toEqual(['data purchase: facilitator down']);
    expect(out.choice.source).toBe('deterministic');
    expect(posted).toHaveLength(1);
  });
});
