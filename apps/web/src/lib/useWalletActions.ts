'use client';

import { useCallback, useState } from 'react';
import { connectWallet, isUserRejection, switchToHederaTestnet } from './wallet';

function messageOf(err: unknown): string {
  if (isUserRejection(err)) return 'Request cancelled in your wallet.';
  if (err && typeof err === 'object') {
    const e = err as { shortMessage?: unknown; message?: unknown };
    if (typeof e.shortMessage === 'string') return e.shortMessage;
    if (typeof e.message === 'string') return e.message;
  }
  return 'The wallet request failed. Try again.';
}

/** Connect and switch actions with busy and error state, shared by the header and NetworkGuard. */
export function useWalletActions() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    busy,
    error,
    connect: useCallback(() => run(connectWallet), [run]),
    switchNetwork: useCallback(() => run(switchToHederaTestnet), [run]),
  };
}
