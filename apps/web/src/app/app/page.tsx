'use client';

import Link from 'next/link';
import { FundsCard, MIN_GAS } from '@/components/app/FundsCard';
import { LoanList } from '@/components/app/LoanList';
import { Onboarding } from '@/components/app/Onboarding';
import { Card, PageHead, Stat } from '@/components/app/ui';
import { WAD } from '@/lib/app/config';
import { fmt, fmtHf, hasStressTested, hfTone } from '@/lib/app/data';
import { useAppData } from '@/lib/app/store';
import { useAppWallet } from '@/lib/app/wallet';
import s from '@/components/app/app.module.css';

export default function Overview() {
  const w = useAppWallet();
  const { market, balances, loans, rescuing } = useAppData();
  if (!w.ready) return null;
  if (!w.address) return <Onboarding />;

  const open = (loans ?? []).filter((l) => l.debt > 0n);
  const debt = open.reduce((a, l) => a + l.debt, 0n);
  const lowest = open.reduce<bigint | null>((m, l) => (m === null || l.hf < m ? l.hf : m), null);
  const funded = Boolean(balances && balances.hbar >= MIN_GAS && (balances.tbtc >= WAD / 2n || open.length > 0));
  const hasLoan = (loans ?? []).length > 0;
  const protectedLoan = open.some((l) => l.mandate.maxRescueFeeBps > 0);
  const tested = rescuing.length > 0 || hasStressTested(w.address);

  const steps = [
    { done: funded, title: 'Get free test funds', text: 'HBAR for gas and 1 test tBTC.', href: '/app/wallet', cta: 'Fund' },
    { done: hasLoan, title: 'Open your first loan', text: 'Lock tBTC and borrow tUSD.', href: '/app/borrow', cta: 'Borrow' },
    { done: hasLoan && protectedLoan, title: 'Check your protection', text: 'Fee cap, rescue target, autopilot.', href: open[0] ? `/app/loans/${open[0].id}` : '/app/borrow', cta: 'Review' },
    { done: tested, title: 'Stress-test it', text: 'Crash the test price and watch the rescue.', href: open[0] ? `/app/loans/${open[0].id}` : '/app/borrow', cta: 'Test' },
  ];
  const nextIdx = steps.findIndex((x) => !x.done);

  return (
    <>
      <PageHead
        eyebrow="Overview"
        title={
          <>
            Your loans, <em>protected.</em>
          </>
        }
        sub="Everything here is live on Hedera testnet. Every action links to its transaction on HashScan."
      >
        <Link href="/app/borrow" className="btn" data-tone="safe">
          Borrow <span className="btnArrow">→</span>
        </Link>
      </PageHead>

      {rescuing.length ? (
        <Link href={`/app/loans/${rescuing[0]!.id}`} className={`glass ${s.card} ${s.acceptCard}`} style={{ textDecoration: 'none', color: 'inherit' }}>
          <div className={s.cardHead}>
            <h2 className={s.cardTitle}>Rescue in progress on loan #{rescuing[0]!.id.toString()}</h2>
            <span className={s.pill} data-tone="danger">
              <span className={`${s.dot} ${s.dotLive}`} /> live
            </span>
          </div>
          <p className={s.muted}>Agents are bidding to save your loan right now. Open it to watch the sealed bids and accept the best one.</p>
        </Link>
      ) : null}

      <section className={`glass ${s.card}`}>
        <div className={s.grid4}>
          <Stat label="Borrowed" value={fmt(debt, 0)} unit="tUSD" />
          <Stat label="Lowest health" value={lowest === null ? '—' : fmtHf(lowest)} tone={lowest === null ? undefined : hfTone(lowest)} hint={lowest === null ? 'no open loans' : 'rescue opens below 1.05'} />
          <Stat label="tBTC price" value={market ? fmt(market.price, 0) : '…'} unit="tUSD" hint={market?.crashActive ? 'crash simulation running' : 'simulated test feed'} />
          <Stat label="Pool can lend" value={market ? fmt(market.liquidity, 0) : '…'} unit="tUSD" />
        </div>
      </section>

      {nextIdx !== -1 ? (
        <Card title="Get set up" aside={<span className={s.faint}>{steps.filter((x) => x.done).length} of 4 done</span>}>
          <ol className={s.checklist}>
            {steps.map((st, i) => (
              <li key={st.title} className={s.checkItem} data-done={st.done} data-next={i === nextIdx}>
                <span className={s.checkMark}>{st.done ? '✓' : i + 1}</span>
                <span>
                  <strong style={{ fontSize: 'var(--text-sm)' }}>{st.title}</strong>
                  <span className={s.faint} style={{ display: 'block' }}>
                    {st.text}
                  </span>
                </span>
                {!st.done ? (
                  <Link href={st.href} className={`btn ${s.btnSm}`} data-tone={i === nextIdx ? 'safe' : 'glass'}>
                    {st.cta}
                  </Link>
                ) : (
                  <span />
                )}
              </li>
            ))}
          </ol>
        </Card>
      ) : null}

      <div className={s.split}>
        <Card title="My loans" aside={<Link className={s.link} href="/app/loans">All loans →</Link>}>
          <LoanList limit={4} />
        </Card>
        <FundsCard />
      </div>
    </>
  );
}
