'use client';

/**
 * Judge_Mode controls (Req 13): get a funded test loan with a session Agent_Delegate, then
 * "Crash my loan (simulation)". Declines (limits, budget, not configured) offer the Recorded replay.
 */
import Link from 'next/link';
import { useState } from 'react';
import { CrashSimulationBanner } from '@/components/CrashSimulationBanner';
import { setJudgeSession, type JudgeSession, type JudgeTx } from '@/lib/live/judgeSession';
import type { LoanView } from '@/lib/data/poolReader';
import styles from './Cockpit.module.css';

export const CRASH_BUTTON_TEXT = 'Crash my loan (simulation)';
export const REPLAY_LINK_TEXT = 'Recorded replay';

interface Props {
  session: JudgeSession | null;
  loanId: string | null;
  view: LoanView | null;
}

type Notice = { tone: 'ok' | 'fail'; text: string; replay?: string; txs?: JudgeTx[] };

async function callJudge(body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch('/api/judge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = { message: `Judge mode answered ${res.status}` };
  }
  return { ok: res.ok, data };
}

export function JudgePanel({ session, loanId, view }: Props) {
  const [busy, setBusy] = useState<'create' | 'crash' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const mine = session !== null && session.loanId === loanId;
  const roundOpen = Boolean(view?.round);

  const fail = (data: Record<string, unknown>) =>
    setNotice({
      tone: 'fail',
      text: typeof data.message === 'string' ? data.message : 'Judge mode is unavailable right now.',
      replay: typeof data.replay === 'string' ? data.replay : undefined,
    });

  const create = async () => {
    setBusy('create');
    setNotice(null);
    try {
      const { ok, data } = await callJudge({ action: 'create' });
      if (!ok) return fail(data);
      const delegate = data.delegate as { address: `0x${string}`; privateKey: `0x${string}` };
      const txs = (data.txs as JudgeTx[]) ?? [];
      setJudgeSession({ loanId: String(data.loanId), delegateAddress: delegate.address, delegateKey: delegate.privateKey, createdAt: Date.now(), txs });
      const url = new URL(window.location.href);
      url.searchParams.set('loan', String(data.loanId));
      window.history.replaceState(null, '', url);
      setNotice({ tone: 'ok', text: `Loan #${String(data.loanId)} is open on Hedera testnet. Arm call alerts, then crash it.`, txs });
    } catch {
      fail({ replay: '/replay' });
    } finally {
      setBusy(null);
    }
  };

  const crash = async () => {
    if (!loanId) return;
    setBusy('crash');
    setNotice(null);
    try {
      const { ok, data } = await callJudge({ action: 'crash', loanId });
      if (!ok) return fail(data);
      setNotice({ tone: 'ok', text: 'Crash simulation started. Put the phone down: your agent will call.', txs: (data.txs as JudgeTx[]) ?? [] });
    } catch {
      fail({ replay: '/replay' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={styles.judge}>
      <div className={styles.judgeHead}>
        <p className="label">Judge mode</p>
        <p className={styles.judgeNote}>A test loan funded by the project on a simulated-price market. No wallet needed.</p>
      </div>
      <div className={styles.row}>
        {!mine ? (
          <button type="button" className={styles.primary} onClick={create} disabled={busy !== null}>
            {busy === 'create' ? 'Opening loan on testnet…' : 'Get a test loan'}
          </button>
        ) : (
          <button type="button" className={styles.danger} onClick={crash} disabled={busy !== null || roundOpen || view?.crashActive === true}>
            {busy === 'crash' ? 'Starting crash…' : CRASH_BUTTON_TEXT}
          </button>
        )}
        <Link className={styles.ghost} href="/replay">
          {REPLAY_LINK_TEXT}
        </Link>
      </div>
      {mine ? <CrashSimulationBanner active={view?.crashActive === true} variant="inline" reserveSpace /> : null}
      <div role="status" aria-live="polite" className={styles.notice} data-tone={notice?.tone}>
        {notice ? (
          <>
            <p>{notice.text}</p>
            {notice.replay ? (
              <p>
                <Link href={notice.replay}>Watch the {REPLAY_LINK_TEXT} instead</Link>
              </p>
            ) : null}
            {notice.txs?.length ? (
              <ul className={styles.txs}>
                {notice.txs.map((t) => (
                  <li key={t.hash}>
                    <a href={t.url} target="_blank" rel="noopener noreferrer">
                      {t.label} <span aria-hidden="true">↗</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
