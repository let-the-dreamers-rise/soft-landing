import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { BaseError, ContractFunctionRevertedError, encodeErrorResult } from 'viem';
import {
  MIN_OPEN_HF_WAD,
  WAD,
  defaultMandate,
  explainWriteError,
  faucetAbi,
  formatWad,
  healthFactorWad,
  mandateProblem,
  planLoan,
  readOwnWalletConfig,
  sessionDelegate,
} from './ownWallet';

const ADDR = '0x00000000000000000000000000000000000000aa';

describe('own-wallet Judge_Mode helpers', () => {
  it('reads all four addresses or reports which are missing', () => {
    const env = {
      NEXT_PUBLIC_LENDING_POOL_ADDRESS: ADDR,
      NEXT_PUBLIC_FAUCET_ADDRESS: ADDR,
      NEXT_PUBLIC_TBTC_ADDRESS: ADDR,
      NEXT_PUBLIC_FEED_ADDRESS: 'nope',
    };
    expect(readOwnWalletConfig(env)).toEqual({ config: null, missing: ['NEXT_PUBLIC_FEED_ADDRESS'] });
    const ok = readOwnWalletConfig({ ...env, NEXT_PUBLIC_FEED_ADDRESS: ADDR });
    expect(ok.missing).toEqual([]);
    expect(ok.config?.pool).toBe('0x00000000000000000000000000000000000000AA');
  });

  it('property: a planned loan always opens at or above the 1.20 floor and borrows whole tUSD', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: WAD / 10n, max: 100n * WAD }),
        fc.bigInt({ min: 1_000n * WAD, max: 200_000n * WAD }),
        (collateral, price) => {
          const { borrow, hf } = planLoan(collateral, price);
          expect(borrow % WAD).toBe(0n);
          expect(hf).toBeGreaterThanOrEqual(MIN_OPEN_HF_WAD);
          expect(hf).toBe(healthFactorWad(collateral, price, borrow));
        },
      ),
    );
  });

  it('sizes 1 tBTC at $60,000 to a 38,400 tUSD loan at HF 1.25', () => {
    const { borrow, hf } = planLoan(WAD, 60_000n * WAD);
    expect(borrow).toBe(38_400n * WAD);
    expect(formatWad(hf)).toBe('1.25');
  });

  it('the default mandate passes the pool rules and bad mandates are caught', () => {
    const m = defaultMandate(ADDR);
    expect(mandateProblem(m)).toBeNull();
    expect(m.autoAccept).toBe(false);
    expect(mandateProblem({ ...m, targetHF: (105n * WAD) / 100n })).toMatch(/1\.05/);
    expect(mandateProblem({ ...m, maxRescueFeeBps: 1000 })).toMatch(/10 %/);
  });

  it('keeps one session delegate per tab and replaces a corrupt stored key', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const a = sessionDelegate(store);
    expect(sessionDelegate(store).address).toBe(a.address);
    mem.set('soft-landing:session-delegate', 'garbage');
    expect(sessionDelegate(store).address).not.toBe(a.address);
  });

  it('explains a ClaimTooSoon revert with the hours left', () => {
    const data = encodeErrorResult({ abi: faucetAbi, errorName: 'ClaimTooSoon', args: [10_000n + 5n * 3600n] });
    const cause = new ContractFunctionRevertedError({ abi: faucetAbi, data, functionName: 'claim' });
    const err = new BaseError('reverted', { cause });
    expect(explainWriteError(err, 10_000)).toMatch(/every 24 hours; try again in about 5 h/);
  });

  it('explains a wallet rejection', () => {
    expect(explainWriteError({ code: 4001 })).toBe('Request cancelled in your wallet.');
  });
});
