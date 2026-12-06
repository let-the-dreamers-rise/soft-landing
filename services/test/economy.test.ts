import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { validateHcsMessage, type FleetEventMessage, type LedgerMessage, type SealedDecisionMessage } from '@soft-landing/core';
import { buildLeaderboard } from '../src/agents/leaderboard.js';
import { buildLedgerEntry, ProjectAccounts, tinybarsToUsdMicros, tokenToUsdMicros } from '../src/agents/ledger.js';
import { mutateStrategy, runFleetCycle, selectForPruning, windowProfits, type Timed } from '../src/agents/fleet.js';
import { DEFAULT_STRATEGIES, type AgentProfile } from '../src/agents/types.js';

const AGENTS = ['0.0.101', '0.0.102', '0.0.103', '0.0.104'];
const projects = new ProjectAccounts(['0.0.2', '0.0.3']);

const amount = fc.bigInt({ min: 0n, max: 10n ** 12n });
const ledgerMsg: fc.Arbitrary<LedgerMessage> = fc
  .record({
    agent: fc.constantFrom(...AGENTS),
    revenue: amount,
    costs: amount,
    payer: fc.constantFrom('0.0.2', '0.0.3', '0.0.900', '0.0.901'),
    flagged: fc.boolean(),
  })
  .map(({ agent, revenue, costs, payer, flagged }) => {
    if (!flagged) return { type: 'ledger', v: 1, agent, action: 'gas', revenue: revenue.toString(), costs: costs.toString(), txRef: 't' } as LedgerMessage;
    return buildLedgerEntry({ agent, action: 'rescue_fee', revenue, costs, txRef: 't', payer }, projects);
  });

describe('Agent_Ledger entries (Requirements 18.1, 18.6)', () => {
  it('flags revenue by payer against the Project_Account list', () => {
    expect(buildLedgerEntry({ agent: '0.0.101', action: 'rescue_fee', revenue: 5n, txRef: 'x', payer: '0.0.900' }, projects).revenueKind).toBe('external');
    expect(buildLedgerEntry({ agent: '0.0.101', action: 'rescue_fee', revenue: 5n, txRef: 'x', payer: '0.0.2' }, projects).revenueKind).toBe('builder_funded');
  });
  it('refuses revenue without a payer and negative amounts', () => {
    expect(() => buildLedgerEntry({ agent: '0.0.101', action: 'rescue_fee', revenue: 5n, txRef: 'x' }, projects)).toThrow(TypeError);
    expect(() => buildLedgerEntry({ agent: '0.0.101', action: 'gas', costs: -1n, txRef: 'x' }, projects)).toThrow(TypeError);
  });
  it('produces valid HCS messages', () => {
    fc.assert(fc.property(ledgerMsg, (m) => { expect(validateHcsMessage(m).ok).toBe(true); }));
  });
  it('loads Project_Accounts from env, case-insensitively', () => {
    const p = ProjectAccounts.fromConfig({ PROJECT_ACCOUNTS: '0.0.7, 0xAbC0000000000000000000000000000000000001' }, 'missing.json');
    expect(p.has('0xabc0000000000000000000000000000000000001')).toBe(true);
    expect(p.classify('0.0.7')).toBe('builder_funded');
  });
  it('converts units with costs rounded up', () => {
    expect(tinybarsToUsdMicros(100_000_000n, 50_000n)).toBe(50_000n); // 1 HBAR at $0.05
    expect(tinybarsToUsdMicros(1n, 50_000n)).toBe(1n);
    expect(tokenToUsdMicros(10n ** 18n, 10n ** 18n)).toBe(1_000_000n); // 1 tUSD at $1
  });
});

describe('Leaderboard (Requirements 18.2, 18.7, 18.8)', () => {
  it('net profit equals External_Revenue minus costs for any ledger (model-based)', () => {
    fc.assert(
      fc.property(fc.array(ledgerMsg, { maxLength: 60 }), (ledger) => {
        const rows = buildLeaderboard(ledger);
        for (const agent of AGENTS) {
          const mine = ledger.filter((m) => m.agent === agent);
          const ext = mine.reduce((s, m) => s + (m.revenueKind === 'external' ? BigInt(m.revenue) : 0n), 0n);
          const builder = mine.reduce((s, m) => s + (m.revenueKind === 'external' ? 0n : BigInt(m.revenue)), 0n);
          const costs = mine.reduce((s, m) => s + BigInt(m.costs), 0n);
          const row = rows.find((r) => r.agent === agent);
          if (mine.length === 0) { expect(row).toBeUndefined(); continue; }
          expect(row!.netProfit).toBe(ext - costs);
          expect(row!.externalRevenue).toBe(ext);
          expect(row!.builderFundedRevenue).toBe(builder);
        }
        for (let i = 1; i < rows.length; i++) expect(rows[i - 1]!.netProfit >= rows[i]!.netProfit).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
  it('keeps HashScan links of received messages', () => {
    const m = buildLedgerEntry({ agent: '0.0.101', action: 'gas', costs: 3n, txRef: 'x' }, projects);
    const rows = buildLeaderboard([{ topicId: '0.0.9', message: m, consensusTimestamp: '1.0', sequenceNumber: 4, hashscanUrl: 'https://hashscan.io/testnet/topic/0.0.9/message/4', payerAccountId: null, chunks: 1 }]);
    expect(rows[0]!.links).toEqual(['https://hashscan.io/testnet/topic/0.0.9/message/4']);
  });
});

// ---------------------------------------------------------------------------------------------
// Fleet_Manager
// ---------------------------------------------------------------------------------------------

const ts = (s: number) => `${s}.000000000`;
const decision = (agent: string, round: number, at: number): Timed<SealedDecisionMessage> => ({
  message: { type: 'sealed_decision', v: 1, roundId: String(round), agent, drandRound: 1, ct: 'x' },
  consensusTimestamp: ts(at),
});

describe('Fleet_Manager pruning (Requirements 20.8, 20.10)', () => {
  const timedDecision = fc.record({ agent: fc.constantFrom(...AGENTS), round: fc.integer({ min: 1, max: 30 }), at: fc.integer({ min: 1, max: 1000 }) }).map((d) => decision(d.agent, d.round, d.at));
  const timedLedger = fc.record({ m: ledgerMsg, at: fc.integer({ min: 1, max: 1000 }) }).map(({ m, at }) => ({ message: m, consensusTimestamp: ts(at) }));

  it('prunes exactly the agents with negative net profit over the window (model-based)', () => {
    fc.assert(
      fc.property(fc.array(timedDecision, { maxLength: 80 }), fc.array(timedLedger, { maxLength: 80 }), fc.integer({ min: 1, max: 12 }), (decisions, ledger, window) => {
        const pruned = new Set(selectForPruning(windowProfits(AGENTS, decisions, ledger, window)).map((r) => r.agent));
        for (const agent of AGENTS) {
          // Model: earliest decision time per round, take the `window` most recent rounds, sum from the oldest of them.
          const perRound = new Map<string, number>();
          for (const d of decisions) if (d.message.agent === agent) {
            const t = Number(d.consensusTimestamp.split('.')[0]);
            perRound.set(d.message.roundId, Math.min(perRound.get(d.message.roundId) ?? Infinity, t));
          }
          const times = [...perRound.values()].sort((a, b) => b - a).slice(0, window);
          let expected = false;
          if (times.length > 0) {
            const start = times[times.length - 1]!;
            let net = 0n;
            for (const e of ledger) if (e.message.agent === agent && Number(e.consensusTimestamp.split('.')[0]) >= start) {
              net += (e.message.revenueKind === 'external' ? BigInt(e.message.revenue) : 0n) - BigInt(e.message.costs);
            }
            expected = net < 0n;
          }
          expect(pruned.has(agent)).toBe(expected);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('does not prune an agent with no Decision_Record', () => {
    const ledger = [{ message: buildLedgerEntry({ agent: '0.0.101', action: 'gas', costs: 99n, txRef: 'x' }, projects), consensusTimestamp: ts(5) }];
    expect(selectForPruning(windowProfits(['0.0.101'], [], ledger))).toEqual([]);
  });

  it('matches Decision_Records by EVM address and ledger entries by Hedera account for the same agent', () => {
    const evm = '0x7bf37696fa9c4623d9ff7b29cd984d2b32bc6a63';
    const ledger = [{ message: buildLedgerEntry({ agent: '0.0.101', action: 'gas', costs: 99n, txRef: 'x' }, projects), consensusTimestamp: ts(20) }];
    const decisions = [decision(evm, 1, 10)];
    // Only the account id: the record is not found, so nothing can ever be pruned (the live bug).
    expect(windowProfits(['0.0.101'], decisions, ledger)[0]!.rounds).toBe(0);
    const [r] = windowProfits([['0.0.101', evm.toUpperCase().replace('0X', '0x')]], decisions, ledger);
    expect(r).toMatchObject({ agent: '0.0.101', rounds: 1, netProfit: -99n });
    expect(selectForPruning([r!]).map((x) => x.agent)).toEqual(['0.0.101']);
  });
});

describe('runFleetCycle (Requirements 20.8, 20.9)', () => {
  const profile = (name: string, accountId: string, s = 0): AgentProfile => ({
    name, role: 'rescuer', accountId, ensName: `${name}.rescuers.softlanding.eth`, strategy: DEFAULT_STRATEGIES[s]!, endpoint: `https://svc.example/quote/${name}`,
  });

  it('prunes the loser, spawns a mutated replacement, and posts both events with Sepolia tx refs', async () => {
    const fleet = [profile('undercutter', '0.0.101'), profile('patient', '0.0.102', 1)];
    const decisions = [decision('0.0.101', 1, 10), decision('0.0.102', 1, 10)];
    const ledger = [
      { message: buildLedgerEntry({ agent: '0.0.101', action: 'gas', costs: 500n, txRef: 'a' }, projects), consensusTimestamp: ts(11) },
      { message: buildLedgerEntry({ agent: '0.0.102', action: 'rescue_fee', revenue: 900n, costs: 100n, txRef: 'b', payer: '0.0.900' }, projects), consensusTimestamp: ts(11) },
    ];
    const posted: FleetEventMessage[] = [];
    const ens: string[] = [];
    const out = await runFleetCycle({
      fleet, decisions, ledger, generation: 2,
      registry: { remove: async (a) => { ens.push(`-${a.ensName}`); return { txHash: '0xdead' }; }, add: async (a) => { ens.push(`+${a.ensName}`); return { txHash: '0xbeef' }; } },
      createAccount: async () => ({ accountId: '0.0.555' }),
      postEvent: async (e) => { posted.push(e); },
    });
    expect(ens).toEqual(['-undercutter.rescuers.softlanding.eth', '+undercutter-g2.rescuers.softlanding.eth']);
    expect(posted.map((e) => [e.event, e.netProfit, e.txRef])).toEqual([['prune', '-500', '0xdead'], ['spawn', '0', '0xbeef']]);
    for (const e of posted) expect(validateHcsMessage(e).ok).toBe(true);
    expect(out.fleet.map((a) => a.name)).toEqual(['undercutter-g2', 'patient']);
    expect(out.fleet[0]!.strategy.baseBps).not.toBe(DEFAULT_STRATEGIES[0]!.baseBps);
    expect(out.fleet[0]!.endpoint).toBe('https://svc.example/quote/undercutter-g2');
  });

  it('mutated strategies stay inside the parent bounds', () => {
    fc.assert(fc.property(fc.constantFrom(...DEFAULT_STRATEGIES), fc.integer({ min: 1, max: 50 }), (s, g) => {
      const c = mutateStrategy(s, g);
      expect(c.baseBps).toBeGreaterThanOrEqual(s.bounds.minBps);
      expect(c.baseBps).toBeLessThanOrEqual(s.bounds.maxBps);
      expect(c.baseBps).not.toBe(s.baseBps);
    }));
  });
});

describe('leaderboard re-reads the Project_Account list (append-only ledger)', () => {
  it('counts an entry flagged external as builder-funded when its payer is a Project_Account today', async () => {
    const { buildLeaderboard, projectAccountSet } = await import('../src/agents/leaderboard.js');
    const m: LedgerMessage = { type: 'ledger', v: 1, agent: '0.0.11756580', action: 'rescue_fee', revenue: '47254073', costs: '0', txRef: '0xab', payer: '0x81090558EEF8C6D4E965f4Cc242dB1d8Af4272F2', revenueKind: 'external' };
    expect(buildLeaderboard([m])[0]).toMatchObject({ externalRevenue: 47_254_073n, netProfit: 47_254_073n });
    const row = buildLeaderboard([m], projectAccountSet(['0x81090558eef8c6d4e965f4cc242db1d8af4272f2']))[0]!;
    expect(row).toMatchObject({ externalRevenue: 0n, builderFundedRevenue: 47_254_073n, netProfit: 0n });
  });
});
