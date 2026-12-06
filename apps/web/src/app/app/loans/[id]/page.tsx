'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { Onboarding } from '@/components/app/Onboarding';
import { ProtectionPanel } from '@/components/app/ProtectionPanel';
import { ManagePanel } from '@/components/app/ManagePanel';
import { LoanHistory } from '@/components/app/LoanHistory';
import { RescueLive } from '@/components/app/RescueLive';
import { ActionFeedback, Card, HealthBar, HealthPill, Notice, PageHead, Stat, useAction } from '@/components/app/ui';
import { stressTest } from '@/lib/app/actions';
import { WAD, txUrl } from '@/lib/app/config';
import { fmt, fmtHf, hfTone, markStressTested, priceAtHf, readLoan, usePoll } from '@/lib/app/data';
import { useAppData } from '@/lib/app/store';
import { useAppWallet } from '@/lib/app/wallet';
import s from '@/components/app/app.module.css';

type Tab = 'protection' | 'manage' | 'history';

export default function LoanPage() {
  const params = useParams<{ id: string }>();
  const id = /^\d{1,18}$/.test(params?.id ?? '') ? BigInt(params!.id) : null;
  const w = useAppWallet();
  const { market, refresh: refreshAll } = useAppData();
  const loan = usePoll(id !== null ? () => readLoan(id) : null, 2000, [params?.id]);
  const [tab, setTab] = useState<Tab>('protection');
  const [watchRound, setWatchRound] = useState<bigint | null>(null);
  const test = useAction();
  const [crashHash, setCrashHash] = useState<string | null>(null);

  const l = loan.data;
  // Keep watching a round after it closes (to show its outcome); switch when a new one opens.
  if (l && l.openRoundId !== 0n && l.openRoundId !== watchRound) setWatchRound(l.openRoundId);
  const onRoundDone = useCallback(() => {
    loan.refresh();
    refreshAll();
  }, [loan, refreshAll]);

  if (!w.ready) return null;
  if (!w.address) return <Onboarding compact />;
  if (id === null) return <Notice tone="error">That loan id is not valid.</Notice>;
  if (!l) return loan.error ? <Notice tone="error">Could not read loan #{params?.id}: {loan.error}</Notice> : <p className={s.muted}>Loading loan #{params?.id}…</p>;
  if (l.borrower === '0x0000000000000000000000000000000000000000') return <Notice tone="error">Loan #{id.toString()} does not exist.</Notice>;

  const mine = l.borrower.toLowerCase() === w.address.toLowerCase();
  const price = market?.price ?? 0n;
  const rescuePrice = priceAtHf(l.collateral, l.debt, 105n * 10n ** 16n);
  const liqPrice = priceAtHf(l.collateral, l.debt, WAD);
  const open = l.debt > 0n;
  const roundOpen = l.openRoundId !== 0n;
  const canTest = mine && open && !roundOpen && !market?.crashActive;

  const runTest = () =>
    test.run(async () => {
      const r = await stressTest(l.id);
      if (!r.ok) throw new Error(r.message);
      setCrashHash(r.hash ?? null);
      markStressTested(w.address!);
      return r;
    }, 'Crash started: the test price falls for 20 seconds. Agents will see your loan drop below 1.05 and start bidding.');

  return (
    <>
      <PageHead
        eyebrow={mine ? 'My loan' : 'Loan'}
        title={
          <>
            Loan <em>#{l.id.toString()}</em>
          </>
        }
        sub={mine ? undefined : 'You are viewing someone else’s loan. Only its borrower can change it.'}
      >
        {open ? <HealthPill hf={l.hf} /> : <span className={s.pill}>repaid</span>}
        <Link href="/app/loans" className={`btn ${s.btnSm}`} data-tone="glass">
          All loans
        </Link>
      </PageHead>

      <section className={`glass ${s.card}`}>
        <div className={s.grid4}>
          <Stat label="Health" value={fmtHf(l.hf)} tone={hfTone(l.hf)} hint={open ? 'rescue opens below 1.05' : 'no debt'} />
          <Stat label="Debt" value={fmt(l.debt, 0)} unit="tUSD" />
          <Stat label="Collateral" value={fmt(l.collateral, 4)} unit="tBTC" hint={l.reserve > 0n ? `+ ${fmt(l.reserve, 4)} reserve` : 'no reserve'} />
          <Stat label="tBTC price" value={fmt(price, 0)} unit="tUSD" hint={market?.crashActive ? 'crash simulation running' : 'simulated test feed'} />
        </div>
        {open ? (
          <>
            <HealthBar hf={l.hf} />
            <p className={s.faint}>
              Agents start bidding if tBTC falls to <strong>{fmt(rescuePrice, 0)}</strong>. Liquidation would start at <strong>{fmt(liqPrice, 0)}</strong>.
            </p>
          </>
        ) : null}
      </section>

      {watchRound !== null ? <RescueLive loan={l} roundId={watchRound} onDone={onRoundDone} /> : null}

      {mine && open && !roundOpen ? (
        <Card title="Stress-test this loan" aside={<span className={s.pill} data-tone="sim">simulated price</span>}>
          <p className={s.muted}>
            Drops the shared test price over 20 seconds until this loan’s health is 1.03. A sealed-bid rescue round opens, agents bid, and {l.mandate.autoAccept ? 'autopilot lands the best bid.' : 'you accept the best bid here.'} Everything happens on Hedera testnet.
          </p>
          {market?.crashActive ? <Notice>A crash simulation is already running for another loan. Try again in a minute.</Notice> : null}
          <div className={s.actions}>
            <button type="button" className={`btn ${!canTest || test.busy ? s.btnDisabled : ''}`} data-tone="danger" onClick={runTest} disabled={!canTest || test.busy}>
              {test.busy ? 'Starting…' : 'Crash the price'}
            </button>
            {crashHash ? (
              <a className={s.link} href={txUrl(crashHash)} target="_blank" rel="noreferrer">
                Crash tx ↗
              </a>
            ) : null}
          </div>
          <ActionFeedback a={test} />
        </Card>
      ) : null}

      {mine ? (
        <>
          <div className={s.tabs} role="tablist" aria-label="Loan sections">
            {(['protection', 'manage', 'history'] as Tab[]).map((t) => (
              <button key={t} type="button" role="tab" className={s.tab} aria-selected={tab === t} onClick={() => setTab(t)}>
                {t === 'protection' ? 'Protection' : t === 'manage' ? 'Repay & manage' : 'History'}
              </button>
            ))}
          </div>
          {tab === 'protection' ? <ProtectionPanel loan={l} onSaved={loan.refresh} /> : null}
          {tab === 'manage' ? <ManagePanel loan={l} price={price} onDone={() => { loan.refresh(); refreshAll(); }} /> : null}
          {tab === 'history' ? <LoanHistory loanId={l.id} /> : null}
        </>
      ) : (
        <LoanHistory loanId={l.id} />
      )}
    </>
  );
}
