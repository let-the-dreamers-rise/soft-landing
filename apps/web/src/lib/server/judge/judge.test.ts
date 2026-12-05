import { WAD } from '@soft-landing/core';
import { describe, expect, it } from 'vitest';
import { createJudgeHandler, DEFAULT_JUDGE_CONFIG, type JudgeChain, type JudgeLoanState, type TxRef } from './handler';
import { DAY_MS, JudgeLimiter } from './limits';
import { borrowForHf, CRASH_HF, crashTargetPrice, hfAt, judgeLoanTerms, OPEN_HF } from './terms';

const PROJECT = '0x000000000000000000000000000000000000beef' as const;
const DELEGATE = { address: '0x00000000000000000000000000000000000000d1' as const, privateKey: `0x${'11'.repeat(32)}` as const };
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as const;

function fakeChain(over: Partial<{ price: bigint; crash: boolean; loan: JudgeLoanState; fail: boolean }> = {}) {
  const calls: string[] = [];
  let n = 0;
  const tx = (label: string): TxRef => ({ label, hash: h(++n) });
  const state = { price: over.price ?? 60_000n * WAD, crash: over.crash ?? false };
  const chain: JudgeChain = {
    projectAddress: PROJECT,
    latestPrice: async () => state.price,
    crashActive: async () => state.crash,
    getLoan: async () => over.loan ?? { borrower: PROJECT, collateral: WAD, debt: 36_923n * WAD, openRoundId: 0n },
    openLoan: async (terms) => {
      calls.push(`openLoan:${terms.collateral}:${terms.borrow}:${terms.mandate.delegate}`);
      if (over.fail) throw new Error('relay down');
      return { loanId: 42n, txs: [tx('Open loan'), tx('Deposit Top_Up_Reserve')] };
    },
    fundDelegate: async (a, t) => {
      calls.push(`fund:${a}:${t}`);
      return tx('Fund session delegate (testnet HBAR)');
    },
    setPrice: async (p) => {
      calls.push(`setPrice:${p}`);
      state.price = p;
      return tx('Reset simulated price');
    },
    startCrash: async (f, t, d) => {
      calls.push(`crash:${f}:${t}:${d}`);
      state.crash = true;
      return tx('Start crash simulation');
    },
  };
  return { chain, calls };
}

const post = (body: unknown, ip = '203.0.113.9') =>
  new Request('http://localhost/api/judge', { method: 'POST', headers: { 'x-forwarded-for': ip }, body: JSON.stringify(body) });

function handler(chain: JudgeChain | null, budgetHbar = 100, now = () => 1_000_000) {
  return createJudgeHandler({
    chain,
    limiter: new JudgeLimiter({ dailyBudgetTinybar: BigInt(budgetHbar) * 100_000_000n }),
    newDelegate: () => DELEGATE,
    now,
  });
}

describe('judge terms', () => {
  it('opens at HF 1.30 and crashes to HF 1.03, between liquidation and the rescue line', () => {
    const price = 60_000n * WAD;
    const t = judgeLoanTerms(price, DELEGATE.address);
    const hfOpen = hfAt(t.collateral, t.borrow, price);
    expect(hfOpen).toBeGreaterThanOrEqual(OPEN_HF);
    expect(hfOpen - OPEN_HF).toBeLessThan(10n ** 12n);
    expect(t.mandate.delegate).toBe(DELEGATE.address);
    expect(t.mandate.maxRescueFeeBps).toBeLessThan(1000); // below the pool's Max_Bonus
    expect(t.mandate.targetHF).toBeGreaterThan(105n * 10n ** 16n);

    const to = crashTargetPrice(t.collateral, t.borrow);
    const hfCrash = hfAt(t.collateral, t.borrow, to);
    expect(hfCrash).toBeLessThanOrEqual(CRASH_HF + 10n ** 6n);
    expect(hfCrash).toBeLessThan(105n * 10n ** 16n);
    expect(hfCrash).toBeGreaterThan(WAD);
  });

  it('borrowForHf inverts the HF formula', () => {
    expect(borrowForHf(WAD, 50_000n * WAD, 125n * 10n ** 16n)).toBe(32_000n * WAD);
  });
});

describe('JudgeLimiter', () => {
  it('allows 3 loans per client per 24 h and frees them after a day', () => {
    const l = new JudgeLimiter({ dailyBudgetTinybar: 10n ** 12n });
    for (let i = 0; i < 3; i++) expect(l.reserveLoan('a', i, 1n).ok).toBe(true);
    expect(l.reserveLoan('a', 10, 1n)).toEqual({ ok: false, reason: 'loan_limit' });
    expect(l.reserveLoan('b', 10, 1n).ok).toBe(true);
    expect(l.reserveLoan('a', DAY_MS + 5, 1n).ok).toBe(true);
  });

  it('enforces the daily budget across clients and releases failed reservations', () => {
    const l = new JudgeLimiter({ dailyBudgetTinybar: 10n });
    expect(l.reserveLoan('a', 1, 6n).ok).toBe(true);
    expect(l.reserveLoan('b', 2, 6n)).toEqual({ ok: false, reason: 'budget' });
    l.release('loan', 'a', 1, 6n);
    expect(l.spent(3)).toBe(0n);
    expect(l.reserveLoan('b', 4, 6n).ok).toBe(true);
  });
});

describe('/api/judge', () => {
  it('declines with the replay when judge mode is not configured', async () => {
    const res = await handler(null)(post({ action: 'create' }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'not_configured', replay: '/replay' });
  });

  it('rejects malformed requests', async () => {
    const { chain } = fakeChain();
    const handle = handler(chain);
    expect((await handle(post({ action: 'drain' }))).status).toBe(400);
    expect((await handle(post({ action: 'crash', loanId: '1; DROP' }))).status).toBe(400);
    expect((await handle(new Request('http://x', { method: 'POST', body: '{' }))).status).toBe(400);
  });

  it('creates a funded loan with a session delegate and links every tx', async () => {
    const { chain, calls } = fakeChain({ price: 50_000n * WAD });
    const res = await handler(chain)(post({ action: 'create' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ loanId: '42', borrower: PROJECT, delegate: DELEGATE });
    expect(body.terms.priceWad).toBe((60_000n * WAD).toString());
    // Price reset to base first (no crash running), then open, then fund the delegate.
    expect(calls[0]).toBe(`setPrice:${60_000n * WAD}`);
    expect(calls[1]).toMatch(/^openLoan:/);
    expect(calls[2]).toBe(`fund:${DELEGATE.address}:${DEFAULT_JUDGE_CONFIG.delegateFundingTinybar}`);
    expect(body.txs.map((t: { label: string }) => t.label)).toEqual([
      'Reset simulated price',
      'Open loan',
      'Deposit Top_Up_Reserve',
      'Fund session delegate (testnet HBAR)',
    ]);
    expect(body.txs[1].url).toBe(`https://hashscan.io/testnet/transaction/${h(2)}`);
  });

  it('does not reset the price while a crash runs', async () => {
    const { chain, calls } = fakeChain({ price: 50_000n * WAD, crash: true });
    await handler(chain)(post({ action: 'create' }));
    expect(calls.some((c) => c.startsWith('setPrice'))).toBe(false);
  });

  it('declines the 4th loan in 24 h and offers the recorded replay', async () => {
    const { chain } = fakeChain();
    const handle = handler(chain);
    for (let i = 0; i < 3; i++) expect((await handle(post({ action: 'create' }))).status).toBe(200);
    const res = await handle(post({ action: 'create' }));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: 'loan_limit', replay: '/replay' });
  });

  it('declines when the daily HBAR budget is used up', async () => {
    const { chain } = fakeChain();
    const handle = handler(chain, 10); // one create costs 8 HBAR in the estimate
    expect((await handle(post({ action: 'create' }, '1.1.1.1'))).status).toBe(200);
    const res = await handle(post({ action: 'create' }, '2.2.2.2'));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('budget');
  });

  it('does not count a failed create against the visitor', async () => {
    const { chain } = fakeChain({ fail: true });
    const handle = handler(chain);
    for (let i = 0; i < 4; i++) expect((await handle(post({ action: 'create' }))).status).toBe(502);
  });

  it('crashes a judge loan to HF 1.03 over 20 s', async () => {
    const loan = { borrower: PROJECT, collateral: WAD, debt: 36_923n * WAD, openRoundId: 0n };
    const { chain, calls } = fakeChain({ loan });
    const res = await handler(chain)(post({ action: 'crash', loanId: '42' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const to = crashTargetPrice(loan.collateral, loan.debt);
    expect(calls).toEqual([`crash:${60_000n * WAD}:${to}:20`]);
    expect(BigInt(body.hfAfter)).toBeLessThan(105n * 10n ** 16n);
    expect(body.txs[0].label).toBe('Start crash simulation');
  });

  it('refuses to crash loans it does not own, loans with an open round, or during a crash', async () => {
    const other = fakeChain({ loan: { borrower: '0x00000000000000000000000000000000000000aa', collateral: WAD, debt: WAD, openRoundId: 0n } });
    expect((await handler(other.chain)(post({ action: 'crash', loanId: '1' }))).status).toBe(403);
    const open = fakeChain({ loan: { borrower: PROJECT, collateral: WAD, debt: 36_923n * WAD, openRoundId: 3n } });
    expect((await handler(open.chain)(post({ action: 'crash', loanId: '1' }))).status).toBe(409);
    const busy = fakeChain({ crash: true });
    const res = await handler(busy.chain)(post({ action: 'crash', loanId: '1' }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('crash_in_progress');
  });

  it('crashes the visitor own-wallet loan in own-wallet mode, with the same checks', async () => {
    const visitor = { borrower: '0x00000000000000000000000000000000000000aa' as const, collateral: WAD, debt: 36_923n * WAD, openRoundId: 0n };
    const own = fakeChain({ loan: visitor });
    const res = await handler(own.chain)(post({ action: 'crash', loanId: '7', mode: 'own-wallet' }));
    expect(res.status).toBe(200);
    expect(own.calls[0]).toMatch(/^crash:/);
    const gone = fakeChain({ loan: { ...visitor, debt: 0n } });
    expect((await handler(gone.chain)(post({ action: 'crash', loanId: '7', mode: 'own-wallet' }))).status).toBe(404);
    const open = fakeChain({ loan: { ...visitor, openRoundId: 2n } });
    expect((await handler(open.chain)(post({ action: 'crash', loanId: '7', mode: 'own-wallet' }))).status).toBe(409);
  });

  it('limits crashes per visitor', async () => {
    const { chain } = fakeChain();
    const handle = handler(chain);
    for (let i = 0; i < 6; i++) {
      // Each crash ends before the next request in this fake.
      (chain as { crashActive: () => Promise<boolean> }).crashActive = async () => false;
      expect((await handle(post({ action: 'crash', loanId: '42' }))).status).toBe(200);
    }
    expect((await handle(post({ action: 'crash', loanId: '42' }))).status).toBe(429);
  });
});
