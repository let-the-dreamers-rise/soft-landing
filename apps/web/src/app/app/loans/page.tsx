'use client';

import Link from 'next/link';
import { useState } from 'react';
import { LoanList } from '@/components/app/LoanList';
import { Onboarding } from '@/components/app/Onboarding';
import { Card, PageHead } from '@/components/app/ui';
import { useAppWallet } from '@/lib/app/wallet';
import s from '@/components/app/app.module.css';

export default function Loans() {
  const w = useAppWallet();
  const [closed, setClosed] = useState(false);
  if (!w.ready) return null;
  if (!w.address) return <Onboarding compact />;
  return (
    <>
      <PageHead eyebrow="My loans" title={<>Every loan, <em>live.</em></>} sub="Health updates every few seconds from the pool contract. Open a loan to manage it, change its protection or stress-test it.">
        <Link href="/app/borrow" className="btn" data-tone="safe">
          New loan
        </Link>
      </PageHead>
      <Card
        aside={
          <div className={s.tabs} role="tablist" aria-label="Filter">
            <button type="button" role="tab" className={s.tab} aria-selected={!closed} onClick={() => setClosed(false)}>
              Open
            </button>
            <button type="button" role="tab" className={s.tab} aria-selected={closed} onClick={() => setClosed(true)}>
              All
            </button>
          </div>
        }
      >
        <LoanList showClosed={closed} />
      </Card>
    </>
  );
}
