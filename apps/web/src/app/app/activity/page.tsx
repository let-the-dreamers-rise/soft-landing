'use client';

import Link from 'next/link';
import { useState } from 'react';
import { txUrl } from '@/lib/app/config';
import { ago, poolLogs, usePoll } from '@/lib/app/data';
import { useAppData } from '@/lib/app/store';
import { useAppWallet } from '@/lib/app/wallet';
import { describe } from '@/components/app/describe';
import { Card, PageHead, Skeleton } from '@/components/app/ui';
import s from '@/components/app/app.module.css';

export default function ActivityPage() {
  const { address } = useAppWallet();
  const { loans } = useAppData();
  const [scope, setScope] = useState<'mine' | 'all'>(address ? 'mine' : 'all');
  const logs = usePoll(() => poolLogs(200), 6000, []);

  const myLoanIds = new Set((loans ?? []).map((l) => l.id.toString()));
  const myRounds = new Set<string>();
  const events = [...(logs.data ?? [])].sort((a, b) => b.timestamp - a.timestamp);
  for (const e of events) {
    if (e.args.loanId !== undefined && myLoanIds.has(String(e.args.loanId)) && e.args.roundId !== undefined) myRounds.add(String(e.args.roundId));
  }
  const shown =
    scope === 'all'
      ? events
      : events.filter(
          (e) =>
            (e.args.loanId !== undefined && myLoanIds.has(String(e.args.loanId))) ||
            (e.args.roundId !== undefined && myRounds.has(String(e.args.roundId))) ||
            (address && String(e.args.borrower ?? '').toLowerCase() === address.toLowerCase()),
        );

  return (
    <>
      <PageHead
        eyebrow="Ledger"
        title="Activity"
        sub="Everything that happened on the pool, in plain words, with a link to each transaction on HashScan."
      />
      <Card
        aside={
          <div className={s.tabs} role="tablist">
            <button type="button" role="tab" className={s.tab} aria-selected={scope === 'mine'} onClick={() => setScope('mine')} disabled={!address}>
              My loans
            </button>
            <button type="button" role="tab" className={s.tab} aria-selected={scope === 'all'} onClick={() => setScope('all')}>
              Whole pool
            </button>
          </div>
        }
        title={scope === 'mine' ? 'Your activity' : 'Pool activity'}
      >
        {logs.data === null ? (
          <div className={s.rows}>
            <Skeleton width="100%" />
            <Skeleton width="85%" />
            <Skeleton width="70%" />
          </div>
        ) : null}
        {logs.data && !shown.length ? (
          <div className={s.empty}>
            <p className={s.muted}>{scope === 'mine' ? 'Nothing yet for your loans. Open one to get started.' : 'No recent events.'}</p>
            {scope === 'mine' ? (
              <Link href="/app/borrow" className={`btn ${s.btnSm}`} data-tone="safe">
                Open a loan
              </Link>
            ) : null}
          </div>
        ) : null}
        <div className={s.feed}>
          {shown.slice(0, 80).map((e) => {
            const d = describe(e);
            const loanId = e.args.loanId !== undefined ? String(e.args.loanId) : null;
            return (
              <div key={e.index} className={s.feedItem}>
                <span className={s.feedIcon} aria-hidden="true">
                  {d.icon}
                </span>
                <span>
                  {loanId && myLoanIds.has(loanId) ? (
                    <Link className={s.link} href={`/app/loans/${loanId}`}>
                      {d.text}
                    </Link>
                  ) : (
                    d.text
                  )}
                  <span className={s.faint} style={{ display: 'block' }}>
                    {ago(e.timestamp)}
                  </span>
                </span>
                <a className={s.link} href={txUrl(e.txHash)} target="_blank" rel="noreferrer">
                  tx
                </a>
              </div>
            );
          })}
        </div>
      </Card>
    </>
  );
}
