import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { busiestWindow, oracleUsd, stableUsd, summarise, type Liquidation } from '../src/replay/crashReplay.js';

const liq = (ts: number, usd: number, block = ts, pricing: Liquidation['pricing'] = 'stablecoin-at-1usd'): Liquidation => ({
  chain: 'base', protocol: 'morpho', market: 'cbBTC/USDC', block, timestamp: ts, txHash: `0x${ts.toString(16).padStart(64, '0')}`, borrower: '0x0000000000000000000000000000000000000001', repaidUsd: usd, pricing,
});

describe('Crash_Replay aggregation (Requirement 17)', () => {
  it('finds the busiest window', () => {
    const w = busiestWindow([liq(0, 1), liq(100, 5), liq(7200, 10), liq(7300, 10), liq(20000, 3)], 7200);
    // Windows are half-open [start, start + 7200): 100 and 7300 are exactly 7200 s apart and never share one.
    expect(w).toMatchObject({ startTs: 7200, totalUsd: 20, count: 2 });
  });
  it('the busiest window total is at least every other window total (property)', () => {
    fc.assert(fc.property(fc.array(fc.record({ ts: fc.integer({ min: 0, max: 50_000 }), usd: fc.integer({ min: 0, max: 1000 }) }), { minLength: 1, maxLength: 60 }), fc.integer({ min: 0, max: 50_000 }), (xs, start) => {
      const items = xs.map((x) => liq(x.ts, x.usd));
      const best = busiestWindow(items, 7200);
      const other = items.filter((l) => l.timestamp >= start && l.timestamp < start + 7200).reduce((s, l) => s + l.repaidUsd, 0);
      expect(best.totalUsd).toBeGreaterThanOrEqual(other);
    }));
  });
  it('summarises a block range with explorer links and estimate labels', () => {
    const s = summarise({ key: 'k', label: 'L', chain: 'base', contract: '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb', fromBlock: 10, toBlock: 20, items: [liq(10, 5), liq(15, 7, 15, 'oracle-estimate'), liq(30, 100)] });
    expect(s).toMatchObject({ count: 2, totalUsd: 12, estimate: true });
    expect(s.topTxs[0]!.url).toMatch(/^https:\/\/basescan\.org\/tx\/0x/);
    expect(s.pricingNote).toContain('estimate');
  });
  it('converts amounts', () => {
    expect(stableUsd(1_500_000n, 6)).toBe(1.5);
    expect(oracleUsd(10n ** 18n, 18, 3_000n * 10n ** 8n)).toBe(3000);
  });
});
