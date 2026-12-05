import { describe, expect, it } from 'vitest';
import data from '../../data/crashReplay.json';

describe('Crash_Replay dataset (Requirement 17)', () => {
  it('has a source for every figure and at least five explorer links', () => {
    const links = data.summaries.flatMap((s) => s.topTxs.map((t) => t.url));
    expect(links.length).toBeGreaterThanOrEqual(5);
    for (const l of links) expect(l).toMatch(/^https:\/\/(basescan\.org|etherscan\.io|arbiscan\.io)\/tx\/0x[0-9a-f]{64}$/);
    for (const s of data.summaries) {
      expect(s.contract).toMatch(/^0x[0-9a-fA-F]{40}$/);
      if (s.count > 0) expect(s.toBlock).toBeGreaterThanOrEqual(s.fromBlock);
      // Any oracle price not read at the liquidation block must carry the estimate label.
      expect(s.estimate).toBe(s.pricingNote.includes('(estimate)'));
    }
    expect(data.sentora.source).toBe('https://blockster.com/sentora-defi-liquidations-171-million-cryptography-warning');
  });
  it('covers Dec 3 2026 UTC', () => {
    expect(data.window.startUtc.startsWith('2026-12-03')).toBe(true);
  });
});
