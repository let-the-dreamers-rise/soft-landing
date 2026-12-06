'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { acceptRescue } from '@/lib/app/actions';
import { BID_STATUS, CLOSE_REASONS, MAX_BONUS_BPS, txUrl } from '@/lib/app/config';
import { fmt, poolLogs, readRound, short, usePoll, type LoanRow, type PoolEvent } from '@/lib/app/data';
import { useAppWallet } from '@/lib/app/wallet';
import { agentName } from './agentNames';
import { ActionFeedback, Card, useAction } from './ui';
import s from './app.module.css';

function useNow(ms = 500) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const pct = (from: number, to: number, now: number) => Math.max(0, Math.min(100, ((now - from) / Math.max(1, to - from)) * 100));
const left = (to: number, now: number) => Math.max(0, Math.ceil(to - now));

/** A rescue round for one loan, live: sealed bids, reveal, the winner, and the borrower's accept. */
export function RescueLive({ loan, roundId, onDone }: { loan: LoanRow; roundId: bigint; onDone?: () => void }) {
  const w = useAppWallet();
  const now = useNow();
  const round = usePoll(() => readRound(roundId), 1500, [roundId.toString()]);
  const outcome = usePoll<PoolEvent | null>(
    async () => {
      const r = round.data;
      if (!r || r.state === 1) return null;
      const logs = await poolLogs(100);
      return logs.find((e) => (e.name === 'RescueSettled' || e.name === 'RoundClosed') && (e.args.roundId as bigint) === roundId) ?? null;
    },
    3000,
    [roundId.toString(), round.data?.state],
  );
  const a = useAction();
  const r = round.data;
  const isBorrower = Boolean(w.address && w.address.toLowerCase() === loan.borrower.toLowerCase());

  const doneRef = useRef(false);
  useEffect(() => {
    if (r && r.state !== 1 && onDone && !doneRef.current) {
      doneRef.current = true;
      onDone();
    }
  }, [r, onDone]);

  const sortedBids = useMemo(() => (r ? r.bids.map((b, i) => ({ ...b, i })).sort((x, y) => (x.status === 1 && y.status === 1 ? x.feeBps - y.feeBps : y.status - x.status)) : []), [r]);

  if (!r) {
    return (
      <Card title="Rescue round" aside={<span className={s.faint}>loading…</span>}>
        <p className={s.muted}>Reading round #{roundId.toString()} from the pool…</p>
      </Card>
    );
  }

  const phases = [
    { key: 'bidding', label: 'Sealed bids', from: r.openedAt, to: r.endTime },
    { key: 'revealing', label: 'Reveal', from: r.endTime, to: r.revealEnd },
    { key: 'consent', label: loan.mandate.autoAccept ? 'Autopilot' : 'Your OK', from: r.revealEnd, to: r.consentEnd },
    { key: 'closed', label: 'Settled', from: r.consentEnd, to: r.consentEnd + 1 },
  ];
  const settled = r.state === 2;
  const closed = r.state === 3;
  const winner = r.winner.found ? r.winner : null;
  const consentOpen = r.phase === 'consent' && now >= r.revealEnd && now < r.consentEnd;
  const ev = outcome.data;

  return (
    <Card
      tone={consentOpen && !loan.mandate.autoAccept ? 'accept' : undefined}
      title={settled ? 'Rescued' : closed ? 'Round closed' : 'Rescue in progress'}
      aside={
        settled ? (
          <span className={s.pill} data-tone="safe">settled</span>
        ) : closed ? (
          <span className={s.pill}>closed</span>
        ) : (
          <span className={s.pill} data-tone="danger">
            <span className={`${s.dot} ${s.dotLive}`} /> round #{roundId.toString()}
          </span>
        )
      }
    >
      {!settled && !closed ? (
        <div className={s.phaseTrack}>
          {phases.map((p) => (
            <div key={p.key} className={s.phase} data-active={r.phase === p.key}>
              <div className={s.phaseBar}>
                <div className={s.phaseFill} style={{ width: `${p.key === 'closed' ? 0 : pct(p.from, p.to, now)}%` }} />
              </div>
              <span>
                {p.label}
                {r.phase === p.key && p.key !== 'closed' ? ` · ${left(p.to, now)}s` : ''}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {settled && ev?.name === 'RescueSettled' ? (
        <div className={s.grid3}>
          <div className={s.stat}>
            <span className="label">Winner</span>
            <span className={s.statValue} style={{ fontSize: 'var(--text-lg)' }}>{agentName(ev.args.winner as string)}</span>
          </div>
          <div className={s.stat}>
            <span className="label">Fee paid</span>
            <span className={`${s.statValue} ${s.tone_safe}`}>{((ev.args.feeBps as number) / 100).toFixed(2)}%</span>
            <span className={s.faint}>vs up to {MAX_BONUS_BPS / 100}% in a liquidation</span>
          </div>
          <div className={s.stat}>
            <span className="label">Debt repaid</span>
            <span className={s.statValue}>{fmt(ev.args.repay as bigint, 0)}<span className={s.statUnit}>tUSD</span></span>
            <a className={s.link} href={txUrl(ev.txHash)} target="_blank" rel="noreferrer">
              Settlement on HashScan ↗
            </a>
          </div>
        </div>
      ) : null}
      {closed && ev?.name === 'RoundClosed' ? <p className={s.muted}>Ended without a rescue: {CLOSE_REASONS[Number(ev.args.reason)] ?? 'closed'}.</p> : null}

      <div className={s.bidList}>
        {sortedBids.length === 0 && r.phase === 'bidding' ? <p className={s.muted}>Waiting for agents to post sealed bids… They are encrypted to a drand round, so nobody can read them until bidding ends.</p> : null}
        {sortedBids.map((b) => {
          const revealed = b.status === 1 || b.status === 3 || b.status === 4;
          const isWin = Boolean(winner && winner.index === b.i);
          return (
            <div key={`${b.bidder}-${b.i}`} className={s.bid} data-win={isWin}>
              <span>
                <strong>{agentName(b.bidder)}</strong>
                <span className={s.faint} style={{ display: 'block' }}>
                  {short(b.bidder)} · {BID_STATUS[b.status] ?? ''}
                </span>
              </span>
              <span className={revealed ? '' : s.cipher}>{revealed ? `${(b.feeBps / 100).toFixed(2)}%` : 'sealed ▓▓▓▓'}</span>
              <span>{isWin ? <span className={s.pill} data-tone="safe">best</span> : null}</span>
            </div>
          );
        })}
      </div>

      {consentOpen && winner ? (
        loan.mandate.autoAccept ? (
          <p className={s.muted}>Autopilot is on: the best bid ({(winner.feeBps / 100).toFixed(2)}%) settles on its own when this window ends. You can also accept now.</p>
        ) : (
          <p className={s.muted}>
            Best bid: <strong>{agentName(winner.bidder)}</strong> at <strong>{(winner.feeBps / 100).toFixed(2)}%</strong>. Accept within {left(r.consentEnd, now)} seconds or the round closes.
          </p>
        )
      ) : null}
      {consentOpen && winner && isBorrower ? (
        <div className={s.actions}>
          <button type="button" className={`btn ${a.busy ? s.btnDisabled : ''}`} data-tone="safe" data-size="lg" disabled={a.busy} onClick={() => a.run(async (onStep) => acceptRescue(await w.signer(), roundId, onStep), 'Rescue accepted. Your loan is back to a safe health.')}>
            Land it · accept {(winner.feeBps / 100).toFixed(2)}% <span className="btnArrow">→</span>
          </button>
          <span className={s.countdown}>{left(r.consentEnd, now)}s</span>
        </div>
      ) : null}
      <ActionFeedback a={a} />
    </Card>
  );
}
