/**
 * POST /api/judge (Req 13): Judge_Mode on Hedera testnet.
 *
 * - `{ action: 'create' }`: opens a test Loan on the Simulated_Feed market, funded by the project
 *   account, with a fresh session Agent_Delegate key. The delegate gets a little testnet HBAR for
 *   gas and can only do what the on-chain Rescue_Mandate allows (top up to the per-command limit
 *   from the loan's own reserve, or accept the winning rescue).
 * - `{ action: 'crash', loanId }`: starts Crash_Simulation_Mode on the SimulatedFeed down to the
 *   price where that loan's HF is 1.03, so a Rescue_Round opens and the full flow runs on testnet.
 *
 * - { action: 'create', phone: true }: the same loan, but the Rescue_Mandate names the Phone_Agent
 *   (PHONE_AGENT_ADDRESS) as Agent_Delegate, and crashing it rings the Borrower's phone (Req 27.1).
 *
 * Limits: 3 loans and 6 crashes per visitor per 24 h and a daily HBAR budget. When a limit is hit
 * or Judge_Mode is not configured, the reply says why and points at the "Recorded replay".
 */
import type { PhoneLink } from '../phone';
import type { JudgeLimiter } from './limits';
import { CRASH_DURATION_S, crashTargetPrice, hfAt, judgeLoanTerms } from './terms';

export const REPLAY_PATH = '/replay';

export interface TxRef {
  label: string;
  hash: `0x${string}`;
}

export interface JudgeLoanState {
  borrower: `0x${string}`;
  collateral: bigint;
  debt: bigint;
  openRoundId: bigint;
  /** The Rescue_Mandate's Agent_Delegate, when the chain reports it. */
  delegate?: `0x${string}`;
}

/** Chain access the handler needs. The live implementation is in chain.ts; tests pass a fake. */
export interface JudgeChain {
  /** Project account that funds and owns judge loans. */
  projectAddress: `0x${string}`;
  latestPrice(): Promise<bigint>;
  crashActive(): Promise<boolean>;
  getLoan(loanId: bigint): Promise<JudgeLoanState>;
  /** Mints/approves as needed, opens the loan, deposits the reserve. Returns the loan id and txs. */
  openLoan(terms: ReturnType<typeof judgeLoanTerms>): Promise<{ loanId: bigint; txs: TxRef[] }>;
  /** Sends testnet HBAR to the delegate so it can pay gas. */
  fundDelegate(address: `0x${string}`, tinybar: bigint): Promise<TxRef>;
  /** Owner-only: resets the price before a new loan when no crash is running. */
  setPrice(priceWad: bigint): Promise<TxRef>;
  startCrash(fromWad: bigint, toWad: bigint, durationS: number): Promise<TxRef>;
}

export interface JudgeConfig {
  /** Price new judge loans open at, WAD. Default: the deploy price, 60,000 tUSD per tBTC. */
  basePriceWad: bigint;
  /** HBAR sent to each session delegate, tinybars. */
  delegateFundingTinybar: bigint;
  /** Budget estimate for one create (funding + gas), tinybars. */
  createCostTinybar: bigint;
  /** Budget estimate for one crash (gas), tinybars. */
  crashCostTinybar: bigint;
}

export const DEFAULT_JUDGE_CONFIG: JudgeConfig = {
  basePriceWad: 60_000n * 10n ** 18n,
  delegateFundingTinybar: 300_000_000n, // 3 HBAR: enough for a handful of delegate transactions
  createCostTinybar: 800_000_000n, // 3 HBAR funding + about 5 HBAR of gas, rounded up
  crashCostTinybar: 100_000_000n,
};

export interface JudgeDeps {
  /** Null when the server has no judge key or deployment: replies 503 with the replay. */
  chain: JudgeChain | null;
  limiter: JudgeLimiter;
  config?: JudgeConfig;
  now?: () => number;
  /** New session delegate key pair. */
  newDelegate: () => { address: `0x${string}`; privateKey: `0x${string}` };
  hashscanTx?: (hash: string) => string;
  /** Phone_Call_Service link (Req 27.1): phone loans name the Phone_Agent as delegate; their crash rings the phone. */
  phone?: PhoneLink | null;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

const MESSAGES = {
  not_configured: 'Judge mode is not configured on this deployment yet.',
  loan_limit: 'You have opened 3 judge loans in the last 24 hours, the limit.',
  crash_limit: 'You have crashed 6 times in the last 24 hours, the limit.',
  budget: "Today's testnet HBAR budget for judge mode is used up.",
  phone_not_configured: 'Phone calls are not configured on this deployment (PHONE_AGENT_ADDRESS is not set).',
} as const;

function decline(reason: keyof typeof MESSAGES, status: number): Response {
  return json({ error: reason, message: MESSAGES[reason], replay: REPLAY_PATH }, status);
}

function clientKey(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
}

const defaultHashscan = (hash: string) => `https://hashscan.io/testnet/transaction/${hash}`;

export function createJudgeHandler(deps: JudgeDeps): (req: Request) => Promise<Response> {
  const config = deps.config ?? DEFAULT_JUDGE_CONFIG;
  const now = deps.now ?? Date.now;
  const link = deps.hashscanTx ?? defaultHashscan;
  const withLinks = (txs: TxRef[]) => txs.map((t) => ({ ...t, url: link(t.hash) }));

  return async function handle(req: Request): Promise<Response> {
    let body: unknown;
    try {
      const raw = await req.text();
      if (raw.length > 512) return json({ error: 'invalid_request' }, 400);
      body = JSON.parse(raw);
    } catch {
      return json({ error: 'invalid_request' }, 400);
    }
    const action = (body as { action?: unknown })?.action;
    if (action !== 'create' && action !== 'crash') return json({ error: 'invalid_request' }, 400);
    const chain = deps.chain;
    if (!chain) return decline('not_configured', 503);
    const client = clientKey(req);
    const at = now();

    if (action === 'create') {
      const phoneLoan = (body as { phone?: unknown }).phone === true;
      if (phoneLoan && !deps.phone) return decline('phone_not_configured', 503);
      const limit = deps.limiter.reserveLoan(client, at, config.createCostTinybar);
      if (!limit.ok) return decline(limit.reason, 429);
      try {
        const txs: TxRef[] = [];
        let price = await chain.latestPrice();
        if (!(await chain.crashActive()) && price !== config.basePriceWad) {
          txs.push(await chain.setPrice(config.basePriceWad));
          price = config.basePriceWad;
        }
        // A phone loan names the Phone_Agent as Agent_Delegate; its key stays on the phone server.
        const delegate = phoneLoan && deps.phone ? { address: deps.phone.agentAddress, privateKey: null } : deps.newDelegate();
        const terms = judgeLoanTerms(price, delegate.address);
        const opened = await chain.openLoan(terms);
        txs.push(...opened.txs);
        txs.push(await chain.fundDelegate(delegate.address, config.delegateFundingTinybar));
        return json({
          loanId: opened.loanId.toString(),
          borrower: chain.projectAddress,
          delegate,
          phoneAgent: phoneLoan,
          terms: {
            collateral: terms.collateral.toString(),
            debt: terms.borrow.toString(),
            reserve: terms.reserve.toString(),
            perCommandTopUp: terms.mandate.perCommandTopUp.toString(),
            maxRescueFeeBps: terms.mandate.maxRescueFeeBps,
            targetHF: terms.mandate.targetHF.toString(),
            priceWad: price.toString(),
          },
          txs: withLinks(txs),
        });
      } catch (err) {
        deps.limiter.release('loan', client, at, config.createCostTinybar);
        return json({ error: 'chain_error', message: errorText(err), replay: REPLAY_PATH }, 502);
      }
    }

    // crash
    const rawId = (body as { loanId?: unknown }).loanId;
    if (typeof rawId !== 'string' || !/^\d{1,18}$/.test(rawId)) return json({ error: 'invalid_request' }, 400);
    const loanId = BigInt(rawId);
    let loan: JudgeLoanState;
    try {
      loan = await chain.getLoan(loanId);
    } catch (err) {
      return json({ error: 'chain_error', message: errorText(err) }, 502);
    }
    // Own-wallet mode (Req 24.1): a visitor's own loan on this pool, same limits and the same shared feed.
    const ownWallet = (body as { mode?: unknown }).mode === 'own-wallet';
    if (ownWallet && (loan.debt === 0n || /^0x0{40}$/i.test(loan.borrower))) {
      return json({ error: 'no_loan', message: 'That loan does not exist or is already repaid.' }, 404);
    }
    if (!ownWallet && loan.borrower.toLowerCase() !== chain.projectAddress.toLowerCase()) {
      return json({ error: 'not_a_judge_loan', message: 'Only judge-mode loans can be crashed from here.' }, 403);
    }
    if (loan.openRoundId !== 0n) return json({ error: 'round_open', message: 'A rescue round is already open for this loan.' }, 409);
    try {
      if (await chain.crashActive()) {
        return json({ error: 'crash_in_progress', message: 'A crash simulation is already running. Watch it land.' }, 409);
      }
    } catch (err) {
      return json({ error: 'chain_error', message: errorText(err) }, 502);
    }
    const limit = deps.limiter.reserveCrash(client, at, config.crashCostTinybar);
    if (!limit.ok) return decline(limit.reason, 429);
    try {
      const from = await chain.latestPrice();
      const to = crashTargetPrice(loan.collateral, loan.debt);
      if (to >= from) {
        deps.limiter.release('crash', client, at, config.crashCostTinybar);
        return json({ error: 'already_low', message: 'The price is already at or below the crash level for this loan.' }, 409);
      }
      const tx = await chain.startCrash(from, to, CRASH_DURATION_S);
      // Ring the phone now for a loan the Phone_Agent looks after (Req 27.1). Never blocks the crash.
      const isPhoneLoan = Boolean(deps.phone && loan.delegate && loan.delegate.toLowerCase() === deps.phone.agentAddress.toLowerCase());
      const phone = isPhoneLoan && deps.phone?.notify ? await deps.phone.notify(rawId).catch(() => ({ status: 'unreachable' as const })) : null;
      return json({
        loanId: rawId,
        fromPriceWad: from.toString(),
        toPriceWad: to.toString(),
        durationS: CRASH_DURATION_S,
        hfAfter: hfAt(loan.collateral, loan.debt, to).toString(),
        txs: withLinks([tx]),
        ...(isPhoneLoan ? { phone: phone ?? { status: 'mayday', reason: 'the phone agent calls when the Mayday lands' } } : {}),
      });
    } catch (err) {
      deps.limiter.release('crash', client, at, config.crashCostTinybar);
      return json({ error: 'chain_error', message: errorText(err), replay: REPLAY_PATH }, 502);
    }
  };
}

function errorText(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { shortMessage?: unknown; message?: unknown };
    if (typeof e.shortMessage === 'string') return e.shortMessage;
    if (typeof e.message === 'string') return e.message.slice(0, 300);
  }
  return 'Chain request failed';
}
