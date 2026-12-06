'use client';

import { claimFaucet, requestGas } from '@/lib/app/actions';
import { WAD } from '@/lib/app/config';
import { fmt, fmtHbar } from '@/lib/app/data';
import { useAppData } from '@/lib/app/store';
import { useAppWallet } from '@/lib/app/wallet';
import { ActionFeedback, Card, useAction } from './ui';
import s from './app.module.css';

export const MIN_GAS = 2n * WAD;

/** One tap: free HBAR for gas (server) then 1 test tBTC from the faucet (signed by the visitor). */
export function FundsCard() {
  const w = useAppWallet();
  const { balances, refresh } = useAppData();
  const a = useAction();
  const needGas = balances ? balances.hbar < MIN_GAS : true;
  const needTbtc = balances ? balances.tbtc < WAD / 2n : true;

  const go = () =>
    a.run(async (onStep) => {
      if (!w.address) throw new Error('Connect a wallet first.');
      if (needGas) {
        onStep({ label: 'Free test HBAR for gas', status: 'pending' });
        const g = await requestGas(w.address);
        if (!g.ok) throw new Error(g.message);
        onStep({ label: 'Free test HBAR for gas', status: 'done', hash: g.hash });
        // The relay needs a moment to see the new (hollow) account.
        await new Promise((r) => setTimeout(r, 2500));
      }
      if (needTbtc) await claimFaucet(await w.signer(), onStep);
      refresh();
    }, 'Funded. You are ready to borrow.');

  return (
    <Card title="Test funds" aside={<span className={s.pill}>free</span>}>
      <div className={s.grid2}>
        <div className={s.stat}>
          <span className="label">HBAR for gas</span>
          <span className={`${s.statValue} ${needGas ? s.tone_watch : ''}`}>{balances ? fmtHbar(balances.hbar) : '…'}</span>
        </div>
        <div className={s.stat}>
          <span className="label">Test tBTC</span>
          <span className={`${s.statValue} ${needTbtc ? s.tone_watch : ''}`}>{balances ? fmt(balances.tbtc, 4) : '…'}</span>
        </div>
      </div>
      <p className={s.muted}>
        {needGas || needTbtc
          ? 'One tap sends you free testnet HBAR for gas and claims 1 test tBTC to use as collateral.'
          : 'You have enough to borrow and run a few rescues. The tBTC faucet allows one claim per day.'}
      </p>
      <div className={s.actions}>
        <button type="button" className={`btn ${a.busy || !(needGas || needTbtc) ? s.btnDisabled : ''}`} data-tone="safe" onClick={go} disabled={a.busy || !(needGas || needTbtc)}>
          {a.busy ? 'Funding…' : needGas || needTbtc ? 'Get free test funds' : 'Funded'}
        </button>
        <a className={s.link} href="https://portal.hedera.com/faucet" target="_blank" rel="noreferrer">
          Hedera faucet ↗
        </a>
      </div>
      <ActionFeedback a={a} />
    </Card>
  );
}
