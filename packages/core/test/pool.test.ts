import { describe, expect, it } from 'vitest';
import { createPoolClient, normalizeBid, normalizeLoan, normalizeRound, parseDeployments } from '../src/pool.js';

const A = '0x' + '11'.repeat(20);
const good = {
  chainId: 296,
  contracts: { tBTC: A, tUSD: A, SimulatedFeed: A, LendingPool: A, TestTokenFaucet: A },
};

describe('parseDeployments', () => {
  it('accepts the deploy-script shape and checksums addresses', () => {
    const d = parseDeployments(good);
    expect(d.LendingPool).toBe('0x1111111111111111111111111111111111111111');
  });
  it('rejects a wrong chain id', () => {
    expect(() => parseDeployments({ ...good, chainId: 1 })).toThrow(/chainId must be 296/);
  });
  it('rejects a missing or malformed address', () => {
    expect(() => parseDeployments({ chainId: 296, contracts: { ...good.contracts, tUSD: 'nope' } })).toThrow(/tUSD/);
    expect(() => parseDeployments({ chainId: 296 })).toThrow(/contracts/);
  });
});

describe('normalizers', () => {
  it('maps enums and bigints', () => {
    const r = normalizeRound({ loanId: 1n, kind: 1, state: 1, finalized: false, bidCount: 2, winner: 255, maxFeeBps: 500, openedAt: 1n, endTime: 31n, revealEnd: 91n, consentEnd: 121n, drandRound: 9n, targetHF: 10n });
    expect(r.kind).toBe('Liquidation');
    expect(r.state).toBe('Open');
    expect(r.endTime).toBe(31);
    expect(normalizeBid({ bidder: A, committedAt: 5n, feeBps: 40, status: 1, commitment: '0x00' }).status).toBe('Revealed');
    const l = normalizeLoan({ borrower: A, collateral: 1n, debt: 2n, reserve: 3n, openRoundId: 0n, mandate: { maxRescueFeeBps: 500, targetHF: 1n, autoAccept: true, autoAcceptHF: 2n, delegate: A, perCommandTopUp: 4n } });
    expect(l.mandate.maxRescueFeeBps).toBe(500);
  });
});

describe('createPoolClient', () => {
  it('is read-only without a key', async () => {
    const c = createPoolClient({ deployments: parseDeployments(good), rpcUrl: 'http://127.0.0.1:1' });
    await expect(c.finalize(1n)).rejects.toThrow(/read-only/);
  });
});


describe('PoolClient method names match the contract ABI', () => {
  it('every read and write helper calls a function the LendingPool ABI has', async () => {
    const { lendingPoolAbi } = await import('../src/pool.js');
    const names = new Set(lendingPoolAbi.filter((x) => x.type === 'function').map((x) => (x as { name: string }).name));
    for (const fn of ['loanCount', 'getLoan', 'healthFactor', 'getRound', 'getBids', 'roundPhase', 'repayQuote', 'bidCommitment', 'drandRoundForEndTime', 'openRescueRound', 'openLiquidation', 'commit', 'reveal', 'finalize', 'accept', 'settleAuto', 'settleLiquidation', 'backstopLiquidation', 'closeRound']) {
      expect(names.has(fn), fn).toBe(true);
    }
    const c = createPoolClient({ deployments: parseDeployments(good), rpcUrl: 'http://127.0.0.1:1' });
    expect(typeof c.roundPhase).toBe('function');
  });
});
