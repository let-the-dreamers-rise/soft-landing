'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { FundsCard } from '@/components/app/FundsCard';
import { Onboarding } from '@/components/app/Onboarding';
import { PRESETS, mandateFrom, type PresetId } from '@/components/app/protection';
import { ActionFeedback, AmountField, Card, Notice, PageHead, toWad, useAction, wadToInput } from '@/components/app/ui';
import { openLoan } from '@/lib/app/actions';
import { LT, WAD } from '@/lib/app/config';
import { fmt, priceAtHf } from '@/lib/app/data';
import { useAppData } from '@/lib/app/store';
import { useAppWallet } from '@/lib/app/wallet';
import s from '@/components/app/app.module.css';

export default function Borrow() {
  const w = useAppWallet();
  const router = useRouter();
  const { balances, market, refresh } = useAppData();
  const [collateral, setCollateral] = useState('0.8');
  const [reservePct, setReservePct] = useState(20);
  const [safety, setSafety] = useState(1.6);
  const [preset, setPreset] = useState<PresetId>('autopilot');
  const a = useAction();

  const plan = useMemo(() => {
    const c = toWad(collateral) ?? 0n;
    const price = market?.price ?? 0n;
    const reserve = (c * BigInt(reservePct)) / 100n;
    const hf = BigInt(Math.round(safety * 100)) * 10n ** 16n;
    const raw = price > 0n && c > 0n ? (((c * price) / WAD) * LT) / hf : 0n;
    const borrow = (raw / WAD) * WAD;
    return {
      c,
      reserve,
      borrow,
      liqPrice: priceAtHf(c, borrow, WAD),
      rescuePrice: priceAtHf(c, borrow, 105n * 10n ** 16n),
      drop: price > 0n ? Number(((price - priceAtHf(c, borrow, 105n * 10n ** 16n)) * 10000n) / price) / 100 : 0,
    };
  }, [collateral, reservePct, safety, market?.price]);

  if (!w.ready) return null;
  if (!w.address) return <Onboarding compact />;

  const tbtc = balances?.tbtc ?? 0n;
  const need = plan.c + plan.reserve;
  const short = balances ? need > tbtc : false;
  const tooSmall = plan.borrow < WAD;
  const liquidity = market?.liquidity ?? 0n;
  const p = PRESETS.find((x) => x.id === preset)!;

  const submit = async () => {
    const res = await a.run(async (onStep) => {
      const signer = await w.signer();
      return openLoan(signer, { collateral: plan.c, borrow: plan.borrow, reserve: plan.reserve, mandate: mandateFrom(p) }, onStep);
    }, 'Loan opened. Taking you to it…');
    refresh();
    if (res) setTimeout(() => router.push(`/app/loans/${res.loanId}`), 900);
  };

  return (
    <>
      <PageHead eyebrow="Borrow" title={<>Borrow tUSD against <em>test tBTC</em></>} sub="Lock collateral, choose how far the price can fall before agents step in, and open the loan. Three quick signatures." />
      <div className={s.split}>
        <Card title="Your loan">
          <AmountField
            id="collateral"
            label="Collateral"
            hint={`Wallet: ${fmt(tbtc, 4)} tBTC`}
            value={collateral}
            onChange={setCollateral}
            unit="tBTC"
            onMax={() => setCollateral(wadToInput((tbtc * 100n) / BigInt(100 + reservePct), 4))}
          />
          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor="safety">
              <span>Safety</span>
              <span className={s.fieldHint}>opens at health {safety.toFixed(2)}</span>
            </label>
            <input id="safety" className={s.range} type="range" min={1.25} max={2.5} step={0.05} value={safety} onChange={(e) => setSafety(Number(e.target.value))} />
            <div className={s.hfTicks}>
              <span>Borrow more</span>
              <span>Safer</span>
            </div>
          </div>
          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor="reserve">
              <span>Safety reserve</span>
              <span className={s.fieldHint}>{reservePct}% extra tBTC the loan can use</span>
            </label>
            <input id="reserve" className={s.range} type="range" min={0} max={50} step={5} value={reservePct} onChange={(e) => setReservePct(Number(e.target.value))} />
          </div>

          <div className={s.field}>
            <span className={s.fieldLabel}>
              <span>When it gets risky</span>
              <span className={s.fieldHint}>you can change this later</span>
            </span>
            <div className={s.choices}>
              {PRESETS.map((x) => (
                <button key={x.id} type="button" className={s.choice} aria-pressed={preset === x.id} onClick={() => setPreset(x.id)}>
                  <span className={s.choiceTitle}>{x.title}</span>
                  <span className={s.faint}>{x.text}</span>
                </button>
              ))}
            </div>
          </div>
        </Card>

        <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
          <Card title="Summary">
            <div className={s.rows}>
              <div className={s.row}>
                <span className={s.rowKey}>You receive</span>
                <span className={s.rowVal} style={{ fontSize: 'var(--text-lg)' }}>{fmt(plan.borrow, 0)} tUSD</span>
              </div>
              <div className={s.row}>
                <span className={s.rowKey}>You lock</span>
                <span className={s.rowVal}>
                  {fmt(plan.c, 4)} tBTC{plan.reserve > 0n ? ` + ${fmt(plan.reserve, 4)} reserve` : ''}
                </span>
              </div>
              <div className={s.row}>
                <span className={s.rowKey}>Rescue opens at</span>
                <span className={`${s.rowVal} ${s.tone_watch}`}>
                  {fmt(plan.rescuePrice, 0)} tUSD <span className={s.faint}>(−{plan.drop.toFixed(1)}%)</span>
                </span>
              </div>
              <div className={s.row}>
                <span className={s.rowKey}>Liquidation at</span>
                <span className={`${s.rowVal} ${s.tone_danger}`}>{fmt(plan.liqPrice, 0)} tUSD</span>
              </div>
              <div className={s.row}>
                <span className={s.rowKey}>Rescue fee cap</span>
                <span className={s.rowVal}>{(p.fee / 100).toFixed(p.fee % 100 ? 2 : 0)}% · back to health {p.target.toFixed(2)}</span>
              </div>
              <div className={s.row}>
                <span className={s.rowKey}>Today’s liquidation instead</span>
                <span className={s.rowVal}>up to 10% bonus to a liquidator</span>
              </div>
            </div>
            {short ? <Notice tone="danger">You need {fmt(need, 4)} tBTC and have {fmt(tbtc, 4)}. Lower the amount or get test funds.</Notice> : null}
            {tooSmall && plan.c > 0n ? <Notice tone="danger">That is too small to borrow 1 tUSD.</Notice> : null}
            {plan.borrow > liquidity && liquidity > 0n ? <Notice tone="danger">The pool can lend {fmt(liquidity, 0)} tUSD right now.</Notice> : null}
            <button
              type="button"
              className={`btn ${s.btnBlock} ${a.busy || short || tooSmall ? s.btnDisabled : ''}`}
              data-tone="safe"
              data-size="lg"
              onClick={submit}
              disabled={a.busy || short || tooSmall}
            >
              {a.busy ? 'Opening…' : `Borrow ${fmt(plan.borrow, 0)} tUSD`}
            </button>
            <ActionFeedback a={a} />
            <p className={s.faint}>
              Test tokens on Hedera testnet; the price is a labelled simulated feed. Rules are enforced by the <Link className={s.link} href="/app/rescues">LendingPool contract</Link>.
            </p>
          </Card>
          {short ? <FundsCard /> : null}
        </div>
      </div>
    </>
  );
}
