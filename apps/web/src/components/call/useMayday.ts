'use client';

import { useEffect, useState } from 'react';
import { isLiveMayday, msUntilStale } from '@/lib/voice/mayday';
import type { IncomingCall, MaydaySource } from '@/lib/voice/types';

/**
 * Latest live Mayday from a {@link MaydaySource} (Req 9.1). The Call_Screen
 * rings on the same render the message arrives, so the delay to ringing is
 * the source's polling interval. Old Maydays (round fully over) are ignored,
 * and the current one clears itself when its round ends.
 */
export function useMayday(source: MaydaySource | null, now: () => number = Date.now): IncomingCall | null {
  const [call, setCall] = useState<IncomingCall | null>(null);

  useEffect(() => {
    if (!source) return;
    return source.subscribe((next) => {
      if (isLiveMayday(next, now())) setCall(next);
    });
  }, [source, now]);

  useEffect(() => {
    if (!call) return;
    const id = setTimeout(() => setCall((c) => (c === call ? null : c)), msUntilStale(call, now()));
    return () => clearTimeout(id);
  }, [call, now]);

  return source ? call : null;
}
