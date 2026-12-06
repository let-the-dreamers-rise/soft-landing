'use client';

import { useState } from 'react';
import { depositReserve, repay, topUp, withdraw, withdrawReserve } from '@/lib/app/actions';
import { LT, MIN_OPEN_HF, WAD } from '@/lib/app/config';
import { fmt, type LoanRow } from '@/lib/app/data';
import { useAppData } from '@/lib/app/store';
import { useAppWallet } from '@/lib/app/wallet';
import { ActionFeedback, AmountField, Card, toWad, useAction, wadToInput } from './ui';
import s from './app.module.css';

type Mode = 'repay' | 'withdraw' | 'reserve' | 'topup';

/** Repay, withdraw collateral, and move the safety reserve. */
export function ManagePanel({ loan, price, onDone }: { loan: LoanRow; price: bigint; onDone: () => void }) {
  const w = useAppWallet();
  const { balances } = useAppData();
  const [mode, setMode] = useState<Mode>('repay');
  const [amount, setAmount] = useState('');
  const [reserveDir, setReserveDir] = useState<'add' | 'remove'>('add');
  const a = useAction();
  const amt = toWad(amount) ?? 0n;

  // Most collateral that can leave while the loan stays at or above HF 1.20.
  const minCollateral = price > 0n && loan.debt > 0n ? (MIN_OPEN_HF * loan.debt * WAD) / (price * LT) + 1n : 0n;
  const maxWithdraw = loan.collateral > minCollateral ? loan.collateral - minCollateral : 0n;
  const tusd = balances?.tusd ?? 0n;
  const maxRepay = tusd < loan.debt ? tusd : loan.debt;

  const go = async () => {
    const signer = await w.signer();
    if (mode === 'repay') await a.run((o) => repay(signer, loan.id, amt, o), amt === loan.debt ? 'Fully repaid. Withdraw your collateral next.' : 'Repaid.');
    else if (mode === 'withdraw') await a.run((o) => withdraw(signer, loan.id, amt, o), 'Collateral sent back to your wallet.');
    else if (mode === 'reserve') await a.run((o) => (reserveDir === 'add' ? depositReserve(signer, loan.id, amt, o) : withdrawReserve(signer, loan.id, amt, o)), 'Reserve updated.');
    else await a.run((o) => topUp(signer, loan.id, amt, o), 'Reserve moved into the loan. Health is up.');
    setAmount('');
    onDone();
  };

  const tabs: [Mode, string][] = [
    ['repay', 'Repay'],
    ['withdraw', 'Withdraw'],
    ['reserve', 'Reserve'],
    ['topup', 'Top up'],
  ];

  return (
    <Card title="Repay & manage">
      <div className={s.tabs} role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" className={s.tab} aria-selected={mode === k} onClick={() => { setMode(k); setAmount(''); a.reset(); }}>
            {label}
          </button>
        ))}
      </div>
      {mode === 'repay' ? (
        <AmountField id="amt" label="Repay" hint={`Owed ${fmt(loan.debt, 2)} · wallet ${fmt(tusd, 2)} tUSD`} value={amount} onChange={setAmount} unit="tUSD" onMax={() => setAmount(wadToInput(maxRepay, 6))} />
      ) : null}
      {mode === 'withdraw' ? (
        <AmountField id="amt" label="Withdraw collateral" hint={loan.debt > 0n ? `Up to ${fmt(maxWithdraw, 4)} keeps health ≥ 1.20` : `All ${fmt(loan.collateral, 4)} tBTC`} value={amount} onChange={setAmount} unit="tBTC" onMax={() => setAmount(wadToInput(loan.debt > 0n ? maxWithdraw : loan.collateral, 6))} />
      ) : null}
      {mode === 'reserve' ? (
        <>
          <div className={s.tabs} role="tablist" aria-label="Reserve direction">
            <button type="button" role="tab" className={s.tab} aria-selected={reserveDir === 'add'} onClick={() => setReserveDir('add')}>
              Add
            </button>
            <button type="button" role="tab" className={s.tab} aria-selected={reserveDir === 'remove'} onClick={() => setReserveDir('remove')}>
              Take back
            </button>
          </div>
          <AmountField
            id="amt"
            label={reserveDir === 'add' ? 'Add to safety reserve' : 'Take back from reserve'}
            hint={reserveDir === 'add' ? `Wallet ${fmt(balances?.tbtc ?? 0n, 4)} tBTC` : `Reserve ${fmt(loan.reserve, 4)} tBTC`}
            value={amount}
            onChange={setAmount}
            unit="tBTC"
            onMax={() => setAmount(wadToInput(reserveDir === 'add' ? balances?.tbtc ?? 0n : loan.reserve, 6))}
          />
          <p className={s.faint}>The reserve is tBTC parked next to the loan. You (or the phone agent, within your limit) can move it in as collateral in one step.</p>
        </>
      ) : null}
      {mode === 'topup' ? (
        <>
          <AmountField id="amt" label="Move reserve into the loan" hint={`Reserve ${fmt(loan.reserve, 4)} tBTC`} value={amount} onChange={setAmount} unit="tBTC" onMax={() => setAmount(wadToInput(loan.reserve, 6))} />
          <p className={s.faint}>Raises health right away without a new deposit. Useful when a crash is coming.</p>
        </>
      ) : null}
      <div className={s.actions}>
        <button type="button" className={`btn ${amt === 0n || a.busy ? s.btnDisabled : ''}`} data-tone="safe" disabled={amt === 0n || a.busy} onClick={go}>
          {a.busy ? 'Working…' : mode === 'repay' ? 'Repay' : mode === 'withdraw' ? 'Withdraw' : mode === 'reserve' ? (reserveDir === 'add' ? 'Add to reserve' : 'Take back') : 'Top up'}
        </button>
      </div>
      <ActionFeedback a={a} />
    </Card>
  );
}
