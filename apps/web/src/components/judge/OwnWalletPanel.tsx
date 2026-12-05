'use client';

import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPublicClient, http, parseEventLogs, type Address, type Hash } from 'viem';
import { NetworkGuard } from '@/components/NetworkGuard';
import { SimulatedLabel } from '@/components/SimulatedLabel';
import { HASHSCAN_TESTNET_URL, HEDERA_TESTNET_RPC_URL, hederaTestnet } from '@/lib/chain';
import { useNetwork } from '@/lib/useNetwork';
import { getHederaWalletClient } from '@/lib/wallet';
import {
  HEDERA_PORTAL_FAUCET_URL,
  defaultMandate,
  erc20Abi,
  explainWriteError,
  faucetAbi,
  feedAbi,
  formatWad,
  planLoan,
  poolAbi,
  readOwnWalletConfig,
  sessionDelegate,
  type OwnWalletConfig,
} from '@/lib/ownWallet';
import styles from './OwnWalletPanel.module.css';

const publicClient = createPublicClient({ chain: hederaTestnet, transport: http(HEDERA_TESTNET_RPC_URL) });

type Busy = null | 'claim' | 'open' | 'crash';
type TxLink = { label: string; hash: Hash };

interface OwnWalletPanelProps {
  /** Endpoint of the shared Judge_Mode crash control. It must start Crash_Simulation_Mode for this market. */
  crashEndpoint?: string;
}

/** Reads the NEXT_PUBLIC_* addresses. Each one is spelled out so Next.js inlines it at build time. */
function useConfig() {
  return useMemo(
    () =>
      readOwnWalletConfig({
        NEXT_PUBLIC_LENDING_POOL_ADDRESS: process.env.NEXT_PUBLIC_LENDING_POOL_ADDRESS,
        NEXT_PUBLIC_FAUCET_ADDRESS: process.env.NEXT_PUBLIC_FAUCET_ADDRESS,
        NEXT_PUBLIC_TBTC_ADDRESS: process.env.NEXT_PUBLIC_TBTC_ADDRESS,
        NEXT_PUBLIC_FEED_ADDRESS: process.env.NEXT_PUBLIC_FEED_ADDRESS,
      }),
    [],
  );
}

/**
 * Judge_Mode "Use my own wallet" (Requirement 24.1 and 24.2). The visitor's own Hedera testnet account is
 * the Borrower: it claims test tBTC from the public faucet, opens the Loan and pays its own gas. A session
 * Agent_Delegate key lives only in this tab. The crash control is the same one the funded Judge_Mode uses.
 */
export function OwnWalletPanel({ crashEndpoint = '/api/judge' }: OwnWalletPanelProps) {
  const { config, missing } = useConfig();
  if (!config) {
    return (
      <section className={styles.panel} aria-labelledby="own-wallet-title">
        <Header />
        <p className={styles.notice} role="status">
          The own-wallet flow is not configured on this deployment yet. Missing: {missing.join(', ')}.
        </p>
      </section>
    );
  }
  return <ConfiguredPanel config={config} crashEndpoint={crashEndpoint} />;
}

function Header() {
  return (
    <header className={styles.header}>
      <p className="label">Judge mode &middot; your wallet</p>
      <h2 id="own-wallet-title" className={styles.title}>
        Use my own wallet
      </h2>
      <p className={styles.lede}>
        Open a loan from your own Hedera testnet account. You are the borrower, agents rescue you, and their fee comes
        from an account we do not control.
      </p>
    </header>
  );
}

function ConfiguredPanel({ config, crashEndpoint }: { config: OwnWalletConfig; crashEndpoint: string }) {
  const network = useNetwork();
  const account = network.status === 'ready' ? network.account : null;
  const [balance, setBalance] = useState<bigint | null>(null);
  const [price, setPrice] = useState<bigint | null>(null);
  const [canClaim, setCanClaim] = useState<boolean | null>(null);
  const [loanId, setLoanId] = useState<bigint | null>(null);
  const [delegate, setDelegate] = useState<Address | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [txs, setTxs] = useState<TxLink[]>([]);
  const [crashed, setCrashed] = useState(false);

  const readState = useCallback(async () => {
    return Promise.all([
      publicClient.readContract({ address: config.feed, abi: feedAbi, functionName: 'latestPrice' }),
      account
        ? publicClient.readContract({ address: config.collateral, abi: erc20Abi, functionName: 'balanceOf', args: [account] })
        : Promise.resolve(null),
      account
        ? publicClient.readContract({ address: config.faucet, abi: faucetAbi, functionName: 'canClaim', args: [account] })
        : Promise.resolve(null),
    ]);
  }, [account, config]);

  const apply = useCallback(([p, b, c]: Awaited<ReturnType<typeof readState>>) => {
    setPrice(p);
    setBalance(b);
    setCanClaim(c);
  }, []);

  const refresh = useCallback(async () => apply(await readState()), [apply, readState]);

  useEffect(() => {
    let live = true;
    readState().then(
      (s) => live && apply(s),
      () => live && setError('Could not read Hedera testnet. Check your connection and reload.'),
    );
    return () => {
      live = false;
    };
  }, [apply, readState]);

  const plan = useMemo(() => (balance && balance > 0n && price ? planLoan(balance, price) : null), [balance, price]);

  const run = useCallback(
    async (kind: Exclude<Busy, null>, fn: () => Promise<void>) => {
      setBusy(kind);
      setError(null);
      try {
        await fn();
        await refresh();
      } catch (err) {
        setError(explainWriteError(err));
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  const track = (label: string, hash: Hash) => setTxs((t) => [...t, { label, hash }]);

  const claim = () =>
    run('claim', async () => {
      const wallet = await getHederaWalletClient();
      // Simulate first so a ClaimTooSoon revert shows a sentence instead of a failed transaction.
      const { request } = await publicClient.simulateContract({
        account: wallet.account,
        address: config.faucet,
        abi: faucetAbi,
        functionName: 'claim',
      });
      const hash = await wallet.writeContract(request);
      track('Faucet claim', hash);
      await publicClient.waitForTransactionReceipt({ hash });
    });

  const openLoan = () =>
    run('open', async () => {
      if (!plan || !balance) throw new Error('Claim test tBTC first.');
      const sessionKey = sessionDelegate(window.sessionStorage).address;
      setDelegate(sessionKey);
      const wallet = await getHederaWalletClient();
      const allowance = await publicClient.readContract({
        address: config.collateral,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [wallet.account.address, config.pool],
      });
      if (allowance < balance) {
        const hash = await wallet.writeContract({
          address: config.collateral,
          abi: erc20Abi,
          functionName: 'approve',
          args: [config.pool, balance],
        });
        track('Approve tBTC', hash);
        await publicClient.waitForTransactionReceipt({ hash });
      }
      const { request } = await publicClient.simulateContract({
        account: wallet.account,
        address: config.pool,
        abi: poolAbi,
        functionName: 'openLoan',
        args: [balance, plan.borrow, defaultMandate(sessionKey)],
      });
      const hash = await wallet.writeContract(request);
      track('Open loan', hash);
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const [opened] = parseEventLogs({ abi: poolAbi, eventName: 'LoanOpened', logs: receipt.logs });
      if (opened) setLoanId(opened.args.loanId);
    });

  const crash = () =>
    run('crash', async () => {
      if (loanId === null) return;
      const res = await fetch(crashEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'crash', loanId: loanId.toString(), mode: 'own-wallet' }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `The crash control answered ${res.status}.`);
      }
      setCrashed(true);
    });

  const step = !account ? 0 : loanId !== null ? 3 : balance && balance > 0n ? 2 : 1;

  return (
    <MotionConfig reducedMotion="user">
      <section className={styles.panel} aria-labelledby="own-wallet-title">
        <Header />

        <ol className={styles.steps}>
          <Step n={1} done={step > 0} active={step === 0} title="Connect on Hedera testnet">
            <p>Any EVM wallet on chain 296. Your account becomes the borrower on chain.</p>
            {account ? <code className={styles.mono}>{account}</code> : null}
          </Step>

          <Step n={2} done={step > 1} active={step === 1} title="Get test HBAR and test tBTC">
            <p>
              Gas is paid in testnet HBAR from the{' '}
              <a href={HEDERA_PORTAL_FAUCET_URL} target="_blank" rel="noreferrer">
                Hedera Portal faucet
              </a>{' '}
              (free). Collateral is test tBTC with no real value, one claim per account per 24 hours.
            </p>
            <NetworkGuard action="claim test tBTC">
              <button
                type="button"
                className={styles.button}
                onClick={claim}
                disabled={busy !== null || canClaim === false}
                aria-busy={busy === 'claim'}
              >
                {busy === 'claim' ? 'Claiming…' : canClaim === false ? 'Claimed today' : 'Claim test tBTC'}
              </button>
            </NetworkGuard>
            {balance !== null ? (
              <p className={styles.readout}>
                Balance <strong>{formatWad(balance, 4)} tBTC</strong>
              </p>
            ) : null}
          </Step>

          <Step n={3} done={step > 2} active={step === 2} title="Open a loan">
            {plan && price ? (
              <dl className={styles.terms}>
                <div>
                  <dt>Collateral</dt>
                  <dd>{formatWad(balance ?? 0n, 4)} tBTC</dd>
                </div>
                <div>
                  <dt>Borrow</dt>
                  <dd>{formatWad(plan.borrow, 0)} tUSD</dd>
                </div>
                <div>
                  <dt>Health factor</dt>
                  <dd>{formatWad(plan.hf)}</dd>
                </div>
                <div>
                  <dt>
                    Price <SimulatedLabel />
                  </dt>
                  <dd>${formatWad(price, 0)}</dd>
                </div>
                <div>
                  <dt>Mandate</dt>
                  <dd>Fee up to 5 %, rescue to HF 1.15, you consent</dd>
                </div>
                <div>
                  <dt>Session delegate</dt>
                  <dd className={styles.mono}>{delegate ? `${delegate.slice(0, 8)}…${delegate.slice(-6)}` : 'New key, kept in this tab only'}</dd>
                </div>
              </dl>
            ) : (
              <p>Claim test tBTC to size the loan.</p>
            )}
            <NetworkGuard action="open your loan">
              <button
                type="button"
                className={styles.button}
                onClick={openLoan}
                disabled={busy !== null || !plan || loanId !== null}
                aria-busy={busy === 'open'}
              >
                {busy === 'open' ? 'Confirm in your wallet…' : loanId !== null ? `Loan #${loanId} open` : 'Approve and open loan'}
              </button>
            </NetworkGuard>
          </Step>

          <Step n={4} done={crashed} active={step === 3 && !crashed} title="Crash it">
            <p>
              Drops the simulated price on chain so your loan hits Mayday. Agents then bid for the fee to rescue you.
            </p>
            <div className={styles.row}>
              <button
                type="button"
                className={`${styles.button} ${styles.danger}`}
                onClick={crash}
                disabled={busy !== null || loanId === null || crashed}
                aria-busy={busy === 'crash'}
              >
                {busy === 'crash' ? 'Crashing…' : crashed ? 'Crash started' : 'Crash my loan (simulation)'}
              </button>
              <SimulatedLabel detail="Crash_Simulation_Mode lowers the owner-updated SimulatedFeed price on Hedera testnet. It is not a market event.">
                Crash simulation
              </SimulatedLabel>
            </div>
          </Step>
        </ol>

        <AnimatePresence>
          {error ? (
            <motion.p
              key={error}
              className={styles.error}
              role="alert"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              {error}
            </motion.p>
          ) : null}
        </AnimatePresence>

        {txs.length ? (
          <ul className={styles.txs} aria-label="Your transactions on HashScan">
            {txs.map((t) => (
              <li key={t.hash}>
                <span>{t.label}</span>
                <a href={`${HASHSCAN_TESTNET_URL}/transaction/${t.hash}`} target="_blank" rel="noreferrer" className={styles.mono}>
                  {t.hash.slice(0, 10)}… on HashScan
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </MotionConfig>
  );
}

function Step({
  n,
  title,
  done,
  active,
  children,
}: {
  n: number;
  title: string;
  done: boolean;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <li className={styles.step} data-done={done} data-active={active} aria-current={active ? 'step' : undefined}>
      <span className={styles.badge} aria-hidden="true">
        {done ? '✓' : n}
      </span>
      <div className={styles.body}>
        <h3 className={styles.stepTitle}>
          {title}
          {done ? <span className="visually-hidden"> (done)</span> : null}
        </h3>
        {children}
      </div>
    </li>
  );
}
