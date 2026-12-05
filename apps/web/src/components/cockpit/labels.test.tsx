import { WAD } from '@soft-landing/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Altimeter } from '@/components/instruments';
import { JudgePanel, CRASH_BUTTON_TEXT } from './JudgePanel';
import { MarketStrip, marketLabels } from './MarketStrip';
import type { LoanView } from '@/lib/data/poolReader';

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const view = (over: Partial<LoanView> = {}): LoanView => ({
  loanId: '7',
  borrower: '0x00000000000000000000000000000000000000b0',
  collateral: WAD,
  debt: 36_000n * WAD,
  reserve: WAD / 5n,
  hf: 13n * 10n ** 17n,
  price: 60_000n * WAD,
  priceSimulated: true,
  crashActive: false,
  mandate: { perCommandTopUp: WAD / 20n, delegate: '0x00000000000000000000000000000000000000d1', targetHf: 125n * 10n ** 16n, maxRescueFeeBps: 500 },
  round: null,
  readAtMs: 0,
  ...over,
});

describe('simulated labels (Req 2.5, 2.6, 21.1)', () => {
  it('labels a SimulatedFeed price and its HF "Simulated price"', () => {
    const labels = marketLabels(view());
    expect(labels).toEqual({ simulatedPrice: true, crash: false });
    expect(text(renderToStaticMarkup(<MarketStrip price={60_000n * WAD} labels={labels} />))).toContain('Simulated price');
    expect(text(renderToStaticMarkup(<Altimeter hf={1.3} simulated />))).toContain('Simulated price');
  });

  it('shows "Crash simulation" only while the crash runs', () => {
    const during = renderToStaticMarkup(<MarketStrip price={WAD} labels={marketLabels(view({ crashActive: true }))} />);
    expect(text(during)).toContain('Crash simulation');
    expect(during).toContain('data-active="true"');
    const after = renderToStaticMarkup(<MarketStrip price={WAD} labels={marketLabels(view({ crashActive: false }))} />);
    // The space is reserved (no layout jump) but the label is hidden from everyone.
    expect(after).toContain('data-active="false"');
    expect(after).toContain('aria-hidden="true"');
  });

  it('treats a market as simulated unless it says otherwise, and shows nothing without data', () => {
    expect(marketLabels({})).toEqual({ simulatedPrice: true, crash: false });
    expect(marketLabels({ priceSimulated: false })).toEqual({ simulatedPrice: false, crash: false });
    expect(marketLabels(null)).toEqual({ simulatedPrice: false, crash: false });
    expect(text(renderToStaticMarkup(<MarketStrip price={WAD} labels={marketLabels({ priceSimulated: false })} />))).not.toContain('Simulated price');
  });
});

describe('judge panel (Req 13.2, 13.4)', () => {
  const session = { loanId: '7', delegateAddress: '0x00000000000000000000000000000000000000d1' as const, delegateKey: `0x${'11'.repeat(32)}` as const, createdAt: 0, txs: [] };

  it('offers a test loan, and always the recorded replay', () => {
    const html = text(renderToStaticMarkup(<JudgePanel session={null} loanId={null} view={null} />));
    expect(html).toContain('Get a test loan');
    expect(html).toContain('Recorded replay');
    expect(html).not.toContain(CRASH_BUTTON_TEXT);
  });

  it('labels the crash control exactly "Crash my loan (simulation)" for the visitor’s loan', () => {
    const html = renderToStaticMarkup(<JudgePanel session={session} loanId="7" view={view()} />);
    expect(text(html)).toContain('Crash my loan (simulation)');
    expect(CRASH_BUTTON_TEXT).toBe('Crash my loan (simulation)');
  });

  it('disables the crash while a round is open', () => {
    const html = renderToStaticMarkup(
      <JudgePanel session={session} loanId="7" view={view({ round: { id: '3', phase: 'bidding', kind: 'rescue', endTime: 1, revealEnd: 2, consentEnd: 3, drandRound: 4, targetHf: WAD, bidCount: 0, commitments: {}, winner: null } })} />,
    );
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Crash my loan/);
  });
});
