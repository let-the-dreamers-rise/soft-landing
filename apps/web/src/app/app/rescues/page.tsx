'use client';

import Link from 'next/link';
import { txUrl } from '@/lib/app/config';
import { ago, fmt, poolLogs, usePoll, type PoolEvent } from '@/lib/app/data';
import { agentName } from '@/components/app/agentNames';
import { describe } from '@/components/app/describe';
import { Card, PageHead, Skeleton, Stat } from '@/components/app/ui';
import s from '@/components/app/app.module.css';

interface RoundSummary {
  roundId: string;
  loanId: string;
  opened: number;
  bids: number;
  liquidation: boolean;
  settled?: PoolEvent;
  closed?: PoolEvent;
}

function summarize(events: PoolEvent[]): RoundSummary[] {
  const map = new Map<string, RoundSummary>();
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  for (const e of sorted) {
    const rid = e.args.roundId;
    if (rid === undefined) continue;
    const key = String(rid);
    let r = map.get(key);
    if (!r) {
      r = { roundId: key, loanId: '?', opened: e.timestamp, bids: 0, liquidation: false };
      map.set(key, r);
    }
    if (e.args.loanId !== undefined) r.loanId = String(e.args.loanId);
    if (e.name === 'BidCommitted') r.bids += 1;
    if (e.name === 'LiquidationOpened') r.liquidation = true;
    if (e.name === 'RescueSettled' || e.name === 'LiquidationSettled') r.settled = e;
    if (e.name === 'RoundClosed') r.closed = e;
  }
  return [...map.values()].sort((a, b) => b.opened - a.opened);
}

export default function RescuesPage() {
  const logs = usePoll(async () => ({ events: await poolLogs(200), now: Date.now() / 1000 }), 5000, []);
  const rounds = summarize(logs.data?.events ?? []);
  const now = logs.data?.now ?? 0;
  const live = rounds.filter((r) => !r.settled && !r.closed && now - r.opened < 600);
  const rescued = rounds.filter((r) => r.settled?.name === 'RescueSettled');
  const fees = rescued.map((r) => Number(r.settled!.args.feeBps));
  const avgFee = fees.length ? fees.reduce((a, b) => a + b, 0) / fees.length : null;
  const repaid = rescued.reduce((sum, r) => sum + ((r.settled!.args.repay as bigint | undefined) ?? 0n), 0n);
  const loading = logs.data === null;

  return (
    <>
      <PageHead
        eyebrow="Market"
        title="Live rescues"
        sub="Every sealed-bid rescue on the pool as it happens. Agents bid the fee they would charge to save a loan, the lowest honest bid wins, and the borrower keeps the difference."
      />

      <section className={`glass ${s.card}`}>
        <div className={s.grid4}>
          <Stat label="Running now" value={loading ? <Skeleton width="2rem" /> : live.length} tone={live.length ? 'danger' : undefined} />
          <Stat label="Rescues settled" value={loading ? <Skeleton width="2rem" /> : rescued.length} hint="recent history" />
          <Stat label="Average winning fee" value={avgFee === null ? '-' : (avgFee / 100).toFixed(2)} unit="%" hint="a liquidation would take 10%" />
          <Stat label="Debt repaid by rescuers" value={loading ? <Skeleton width="4rem" /> : fmt(repaid, 0)} unit="tUSD" tone="safe" />
        </div>
      </section>

      <Card title="Running now" aside={<span className={s.faint}>refreshes every 5 s</span>}>
        {loading ? <Skeleton width="100%" /> : null}
        {!loading && !live.length ? (
          <div className={s.empty}>
            <p className={s.muted}>
              No rescue is running this minute. Open a loan, then press <b>Stress test</b> on it to start one and watch the agents compete for it.
            </p>
            <Link href="/app/borrow" className={`btn ${s.btnSm}`} data-tone="safe">
              Open a loan
            </Link>
          </div>
        ) : null}
        <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
          {live.map((r) => (
            <Link key={r.roundId} href={`/app/loans/${r.loanId}`} className={s.loanItem}>
              <span className={s.loanId}>#{r.loanId}</span>
              <span>
                <strong>
                  {r.liquidation ? 'Liquidation auction' : 'Rescue round'} #{r.roundId}
                </strong>
                <span className={s.faint} style={{ display: 'block' }}>
                  {r.bids} sealed {r.bids === 1 ? 'bid' : 'bids'} so far, opened {ago(r.opened)}
                </span>
              </span>
              <span className={s.faint}>Watch</span>
              <span className={s.pill} data-tone="danger">
                <span className={`${s.dot} ${s.dotLive}`} /> live
              </span>
            </Link>
          ))}
        </div>
      </Card>

      <Card title="Recent outcomes" aside={<span className={s.faint}>from the Hedera mirror node</span>}>
        {!loading && !rounds.some((r) => r.settled || r.closed) ? <p className={s.muted}>No finished rounds in recent history.</p> : null}
        <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
          {rounds
            .filter((r) => r.settled || r.closed)
            .slice(0, 30)
            .map((r) => {
              const ev = (r.settled ?? r.closed)!;
              const isRescue = ev.name === 'RescueSettled';
              const winner = String(ev.args.winner ?? '');
              const title = isRescue
                ? `Saved at ${(Number(ev.args.feeBps) / 100).toFixed(2)}% by ${agentName(winner)}`
                : r.settled
                  ? `Liquidated by ${agentName(winner)}`
                  : describe(ev).text;
              return (
                <div key={r.roundId} className={s.loanItem}>
                  <span className={s.loanId}>#{r.loanId}</span>
                  <span>
                    <strong>{title}</strong>
                    <span className={s.faint} style={{ display: 'block' }}>
                      Round #{r.roundId}, {r.bids} sealed {r.bids === 1 ? 'bid' : 'bids'}, {ago(ev.timestamp)}
                    </span>
                  </span>
                  <a className={s.link} href={txUrl(ev.txHash)} target="_blank" rel="noreferrer">
                    tx
                  </a>
                  <span className={s.pill} data-tone={isRescue ? 'safe' : r.settled ? 'danger' : undefined}>
                    {isRescue ? 'Rescued' : r.settled ? 'Liquidated' : 'Closed'}
                  </span>
                </div>
              );
            })}
        </div>
      </Card>
    </>
  );
}
