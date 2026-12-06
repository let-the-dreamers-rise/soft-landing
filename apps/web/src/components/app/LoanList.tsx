'use client';

import Link from 'next/link';
import { fmt, fmtHf, hfTone } from '@/lib/app/data';
import { useAppData } from '@/lib/app/store';
import { HealthPill, Skeleton } from './ui';
import s from './app.module.css';

export function LoanList({ limit, showClosed = true }: { limit?: number; showClosed?: boolean }) {
  const { loans, loansLoading } = useAppData();
  if (loans === null) {
    return loansLoading ? (
      <div className={s.rows}>
        <Skeleton width="100%" />
        <Skeleton width="80%" />
      </div>
    ) : null;
  }
  const list = loans.filter((l) => showClosed || l.debt > 0n).slice(0, limit ?? loans.length);
  if (!list.length) {
    return (
      <div className={s.empty}>
        <p className={s.muted}>No loans yet. Open one in under a minute.</p>
        <Link href="/app/borrow" className={`btn ${s.btnSm}`} data-tone="safe">
          Open a loan
        </Link>
      </div>
    );
  }
  return (
    <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
      {list.map((l) => (
        <Link key={l.id.toString()} href={`/app/loans/${l.id}`} className={s.loanItem}>
          <span className={s.loanId}>#{l.id.toString()}</span>
          <span>
            <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{l.debt > 0n ? `${fmt(l.debt, 0)} tUSD` : 'Repaid'}</strong>
            <span className={s.faint} style={{ display: 'block' }}>
              {fmt(l.collateral, 4)} tBTC locked{l.reserve > 0n ? ` · ${fmt(l.reserve, 3)} reserve` : ''}
            </span>
          </span>
          <span className={`${s.hideSm} ${s[`tone_${hfTone(l.hf)}`]}`} style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 'var(--text-lg)' }}>
            {fmtHf(l.hf)}
          </span>
          {l.openRoundId !== 0n ? (
            <span className={s.pill} data-tone="danger">
              <span className={`${s.dot} ${s.dotLive}`} /> rescue live
            </span>
          ) : (
            <HealthPill hf={l.hf} />
          )}
        </Link>
      ))}
    </div>
  );
}
