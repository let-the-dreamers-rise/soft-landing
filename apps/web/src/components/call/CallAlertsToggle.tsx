'use client';

import { useEffect, useState } from 'react';
import { getCallAlerts, type ArmResult } from '@/lib/voice/ring';
import { BellIcon, CheckIcon } from './icons';
import styles from './CallAlertsToggle.module.css';

/**
 * The tap that arms call alerts (Req 9.2). Browsers only allow sound and
 * vibration after a user gesture, so the ringtone, vibration, microphone
 * permission and screen wake lock are all set up here, before any Mayday.
 */
export function CallAlertsToggle({ className }: { className?: string }) {
  const [result, setResult] = useState<ArmResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    const alerts = getCallAlerts();
    setArmed(alerts.armed);
    return alerts.subscribe(() => setArmed(alerts.armed));
  }, []);

  const arm = async () => {
    setBusy(true);
    try {
      setResult(await getCallAlerts().arm());
    } finally {
      setBusy(false);
    }
  };

  const testRing = () => {
    const alerts = getCallAlerts();
    if (!alerts.startRinging()) return;
    setTimeout(() => alerts.stopRinging(), 3200);
  };

  if (!armed) {
    return (
      <div className={className ? `${styles.wrap} ${className}` : styles.wrap}>
        <button type="button" className={styles.arm} onClick={() => void arm()} disabled={busy}>
          <BellIcon width={18} height={18} />
          {busy ? 'Enabling…' : 'Enable call alerts'}
        </button>
        <p className={styles.note}>One tap lets your agent ring this device when a loan is in danger. It also asks for the microphone, so you can talk on the call.</p>
      </div>
    );
  }

  const parts = result
    ? [
        result.audio ? 'ringtone' : null,
        result.vibration ? 'vibration' : null,
        result.mic === 'granted' ? 'microphone' : null,
        result.wakeLock ? 'screen stays awake' : null,
      ].filter(Boolean)
    : [];

  return (
    <div className={className ? `${styles.wrap} ${className}` : styles.wrap}>
      <p className={styles.on}>
        <span className={styles.check}>
          <CheckIcon width={14} height={14} />
        </span>
        Call alerts on
        <button type="button" className={styles.test} onClick={testRing}>
          Test ring
        </button>
      </p>
      {parts.length ? <p className={styles.note}>{parts.join(' · ')}</p> : null}
      {result && result.mic === 'denied' ? (
        <p className={styles.warn}>Microphone blocked: you can still type to your agent during the call.</p>
      ) : null}
    </div>
  );
}
