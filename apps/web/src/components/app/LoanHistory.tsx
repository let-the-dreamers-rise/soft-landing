'use client';

import { txUrl } from '@/lib/app/config';
import { ago, poolLogs, usePoll } from '@/lib/app/data';
import { describe } from './describe';
import { Card } from './ui';
import s from './app.module.css';

export function LoanHistory({ loanId }: { loanId: bigint }) {
  const logs = usePoll(() => poolLogs(100), 6000, [loanId.toString()]);
  const ids = new Set<string>();
  const mine = (logs.data ?? []).filter((e) => {
    if (e.args.loanId === loanId) {
      if (e.args.roundId !== undefined) ids.add(String(e.args.roundId));
      return true;
    }
    return e.args.roundId !== undefined && ids.has(String(e.args.roundId));
  });
  return (
    <Card title="History" aside={<span className={s.faint}>from the Hedera mirror node</span>}>
      {logs.data === null ? <p className={s.muted}>Loading…</p> : null}
      {logs.data && !mine.length ? <p className={s.muted}>No recent events for this loan.</p> : null}
      <div className={s.feed}>
        {mine.map((e) => {
          const d = describe(e);
          return (
            <div key={e.index} className={s.feedItem}>
              <span className={s.feedIcon} aria-hidden="true">
                {d.icon}
              </span>
              <span>
                {d.text}
                <span className={s.faint} style={{ display: 'block' }}>
                  {ago(e.timestamp)}
                </span>
              </span>
              <a className={s.link} href={txUrl(e.txHash)} target="_blank" rel="noreferrer">
                tx ↗
              </a>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
