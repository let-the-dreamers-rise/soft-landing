'use client';

/** Small building blocks shared by every app screen. */
import { useCallback, useState, type ReactNode } from 'react';
import type { Hex } from 'viem';
import { explain, type OnStep } from '@/lib/app/actions';
import { txUrl } from '@/lib/app/config';
import { fmtHf, hfTone } from '@/lib/app/data';
import s from './app.module.css';

export function PageHead({ eyebrow, title, sub, children }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className={s.head}>
      <div>
        {eyebrow ? <p className="label">{eyebrow}</p> : null}
        <h1 className={s.title}>{title}</h1>
        {sub ? <p className={s.sub}>{sub}</p> : null}
      </div>
      {children ? <div className={s.actions}>{children}</div> : null}
    </header>
  );
}

export function Card({ title, aside, children, className, tone }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; tone?: 'accept' }) {
  return (
    <section className={`glass ${s.card} ${tone === 'accept' ? s.acceptCard : ''} ${className ?? ''}`}>
      {title || aside ? (
        <div className={s.cardHead}>
          {title ? <h2 className={s.cardTitle}>{title}</h2> : <span />}
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Stat({ label, value, unit, tone, hint }: { label: string; value: ReactNode; unit?: string; tone?: string; hint?: ReactNode }) {
  return (
    <div className={s.stat}>
      <span className="label">{label}</span>
      <span className={`${s.statValue} ${tone ? s[`tone_${tone}`] : ''}`}>
        {value}
        {unit ? <span className={s.statUnit}>{unit}</span> : null}
      </span>
      {hint ? <span className={s.faint}>{hint}</span> : null}
    </div>
  );
}

export function Skeleton({ width = '6rem' }: { width?: string }) {
  return <span className={s.skeleton} style={{ width, display: 'inline-block' }} aria-hidden="true" />;
}

/** Health on a 1.0 to 2.0 scale, coloured from liquidation (red) to safe (teal). */
export function HealthBar({ hf }: { hf: bigint }) {
  const v = hf === 0n ? 2 : Math.min(2, Math.max(0.9, Number(hf / 10n ** 14n) / 10_000));
  const pct = ((v - 0.9) / 1.1) * 100;
  return (
    <div>
      <div className={s.hfBar} role="meter" aria-valuemin={0.9} aria-valuemax={2} aria-valuenow={v} aria-label={`Health factor ${fmtHf(hf)}`}>
        <span className={s.hfMark} style={{ left: `${pct}%` }} />
      </div>
      <div className={s.hfTicks} aria-hidden="true">
        <span>1.00 liquidation</span>
        <span>1.05 rescue</span>
        <span>1.25</span>
        <span>2.0+</span>
      </div>
    </div>
  );
}

export function HealthPill({ hf }: { hf: bigint }) {
  const tone = hfTone(hf);
  const label = tone === 'danger' ? 'Needs rescue' : tone === 'watch' ? 'Watch' : tone === 'safe' ? 'Healthy' : 'Closed';
  return (
    <span className={s.pill} data-tone={tone === 'safe' ? 'safe' : tone === 'none' ? undefined : 'danger'}>
      <span className={s.dot} />
      {label}
    </span>
  );
}

export function Notice({ tone, children }: { tone?: 'error' | 'safe' | 'danger'; children: ReactNode }) {
  return (
    <div className={s.notice} data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export interface StepState {
  label: string;
  status: 'signing' | 'pending' | 'done';
  hash?: Hex;
}

export function StepList({ steps }: { steps: StepState[] }) {
  if (!steps.length) return null;
  return (
    <ol className={s.steps} aria-live="polite">
      {steps.map((st, i) => (
        <li key={`${st.label}-${i}`} className={s.step}>
          <span className={s.stepIcon} data-status={st.status} aria-hidden="true">
            {st.status === 'done' ? '✓' : ''}
          </span>
          <span>
            {st.label}
            {st.status === 'signing' ? <span className={s.faint}> · confirm in wallet</span> : st.status === 'pending' ? <span className={s.faint}> · on chain…</span> : null}
          </span>
          {st.hash ? (
            <a className={s.link} href={txUrl(st.hash)} target="_blank" rel="noreferrer">
              HashScan ↗
            </a>
          ) : (
            <span />
          )}
        </li>
      ))}
    </ol>
  );
}

/** Runs a multi-step write with progress, a readable error and a success message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<StepState[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const onStep: OnStep = useCallback((st) => {
    setSteps((prev) => {
      const i = prev.findIndex((p) => p.label === st.label && p.status !== 'done');
      if (i === -1) return [...prev, st];
      const next = [...prev];
      next[i] = { ...next[i], ...st };
      return next;
    });
  }, []);

  const run = useCallback(async <T,>(fn: (onStep: OnStep) => Promise<T>, success?: string): Promise<T | null> => {
    setBusy(true);
    setError(null);
    setDone(null);
    setSteps([]);
    try {
      const out = await fn(onStep);
      if (success) setDone(success);
      return out;
    } catch (err) {
      setError(explain(err));
      return null;
    } finally {
      setBusy(false);
    }
  }, [onStep]);

  const reset = useCallback(() => {
    setSteps([]);
    setError(null);
    setDone(null);
  }, []);

  return { busy, steps, error, done, run, reset, setError };
}

export function ActionFeedback({ a }: { a: ReturnType<typeof useAction> }) {
  return (
    <>
      <StepList steps={a.steps} />
      {a.error ? <Notice tone="error">{a.error}</Notice> : null}
      {a.done ? <Notice tone="safe">{a.done}</Notice> : null}
    </>
  );
}

export function AmountField({
  label,
  hint,
  value,
  onChange,
  unit,
  max,
  onMax,
  id,
}: {
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  unit: string;
  max?: string;
  onMax?: () => void;
  id: string;
}) {
  return (
    <div className={s.field}>
      <label className={s.fieldLabel} htmlFor={id}>
        <span>{label}</span>
        {hint ? <span className={s.fieldHint}>{hint}</span> : null}
      </label>
      <div className={s.inputWrap}>
        <input
          id={id}
          className={s.input}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.0"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1'))}
        />
        <span className={s.unit}>{unit}</span>
        {onMax ? (
          <button type="button" className={s.maxBtn} onClick={onMax} title={max ? `Max ${max}` : 'Max'}>
            MAX
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function Toggle({ label, hint, on, onChange }: { label: ReactNode; hint?: ReactNode; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className={s.toggle} onClick={() => onChange(!on)} aria-pressed={on} style={{ background: 'none', border: 0, color: 'inherit', font: 'inherit', textAlign: 'left', width: '100%' }}>
      <span>
        <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{label}</span>
        {hint ? <span className={s.faint} style={{ display: 'block', marginTop: 2 }}>{hint}</span> : null}
      </span>
      <span className={s.switch} data-on={on} aria-hidden="true" />
    </button>
  );
}

/** Parses a decimal string to WAD (18 decimals). Returns null when empty or invalid. */
export function toWad(v: string): bigint | null {
  const t = v.trim();
  if (!t || t === '.') return null;
  const [w = '0', f = ''] = t.split('.');
  if (!/^\d*$/.test(w) || !/^\d*$/.test(f)) return null;
  return BigInt(w || '0') * 10n ** 18n + BigInt((f + '0'.repeat(18)).slice(0, 18) || '0');
}

export function wadToInput(v: bigint, digits = 6): string {
  const scale = 10n ** BigInt(digits);
  const scaled = (v * scale) / 10n ** 18n;
  const whole = scaled / scale;
  const frac = (scaled % scale).toString().padStart(digits, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}
