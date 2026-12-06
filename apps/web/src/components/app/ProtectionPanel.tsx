'use client';

import { useState } from 'react';
import { updateMandate } from '@/lib/app/actions';
import type { LoanRow } from '@/lib/app/data';
import { useAppWallet } from '@/lib/app/wallet';
import { PRESETS, mandateFrom, presetOf } from './protection';
import { ActionFeedback, Card, Notice, Toggle, useAction } from './ui';
import s from './app.module.css';

/** The loan's Rescue_Mandate: enforced by the contract, editable while no round is open. */
export function ProtectionPanel({ loan, onSaved }: { loan: LoanRow; onSaved: () => void }) {
  const w = useAppWallet();
  const m = loan.mandate;
  const [fee, setFee] = useState(m.maxRescueFeeBps);
  const [target, setTarget] = useState(Number(m.targetHF / 10n ** 16n) / 100);
  const [auto, setAuto] = useState(m.autoAccept);
  const a = useAction();
  // When the saved mandate changes on chain, reset the form to it (during render, not in an effect).
  const savedKey = `${m.maxRescueFeeBps}|${m.targetHF}|${m.autoAccept}`;
  const [seen, setSeen] = useState(savedKey);
  if (seen !== savedKey) {
    setSeen(savedKey);
    setFee(m.maxRescueFeeBps);
    setTarget(Number(m.targetHF / 10n ** 16n) / 100);
    setAuto(m.autoAccept);
  }

  const locked = loan.openRoundId !== 0n;
  const draft = mandateFrom({ fee, target, auto, delegate: m.delegate });
  const changed = draft.maxRescueFeeBps !== m.maxRescueFeeBps || draft.targetHF !== m.targetHF || draft.autoAccept !== m.autoAccept;
  const current = presetOf(draft);

  return (
    <Card title="Protection" aside={<span className={s.faint}>enforced by the pool contract</span>}>
      <p className={s.muted}>
        When this loan’s health falls below 1.05, a 30-second sealed-bid round opens. Agents bid the fee they want to repay part of your debt; the lowest bid under your cap wins. Today’s protocols would hand a liquidator up to 10% instead.
      </p>
      <div className={s.choices}>
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={s.choice}
            aria-pressed={current === p.id}
            disabled={locked}
            onClick={() => {
              setFee(p.fee);
              setTarget(p.target);
              setAuto(p.auto);
            }}
          >
            <span className={s.choiceTitle}>{p.title}</span>
            <span className={s.faint}>{p.text}</span>
          </button>
        ))}
      </div>
      <div className={s.grid2}>
        <div className={s.field}>
          <label className={s.fieldLabel} htmlFor="fee">
            <span>Most you’ll pay</span>
            <span className={s.fieldHint}>{(fee / 100).toFixed(2)}% of the rescue</span>
          </label>
          <input id="fee" className={s.range} type="range" min={25} max={900} step={25} value={fee} disabled={locked} onChange={(e) => setFee(Number(e.target.value))} />
        </div>
        <div className={s.field}>
          <label className={s.fieldLabel} htmlFor="target">
            <span>Rescue back to health</span>
            <span className={s.fieldHint}>{target.toFixed(2)}</span>
          </label>
          <input id="target" className={s.range} type="range" min={1.1} max={1.6} step={0.05} value={target} disabled={locked} onChange={(e) => setTarget(Number(e.target.value))} />
        </div>
      </div>
      <Toggle label="Autopilot" hint="Settle the best bid automatically if you don’t answer in time (applies at health 1.04 or below)." on={auto} onChange={(v) => !locked && setAuto(v)} />
      {locked ? <Notice>A rescue round is open, so the contract locks these settings until it ends.</Notice> : null}
      <div className={s.actions}>
        <button
          type="button"
          className={`btn ${!changed || locked || a.busy ? s.btnDisabled : ''}`}
          data-tone="safe"
          disabled={!changed || locked || a.busy}
          onClick={async () => {
            await a.run(async (onStep) => updateMandate(await w.signer(), loan.id, draft, onStep), 'Saved on chain.');
            onSaved();
          }}
        >
          {a.busy ? 'Saving…' : changed ? 'Save protection' : 'Saved'}
        </button>
      </div>
      <ActionFeedback a={a} />
    </Card>
  );
}
