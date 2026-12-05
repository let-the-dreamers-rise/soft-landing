'use client';

/**
 * React hooks for live data: pool polling every 2 s and the mirror-node Bid_Topic stream (Req 12.2, 12.3).
 */
import { pollTopic } from '@soft-landing/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPublicClient, http } from 'viem';
import { hederaTestnet } from '../chain';
import type { Deployment } from '../deployment';
import type { MaydaySource } from '../voice/types';
import { applyMessage, EMPTY_STREAM, latestMaydayForLoan, type StreamState } from './bidStream';
import { readLoanView, type LoanView, type ReadClient } from './poolReader';

export const POOL_POLL_MS = 2000;
export const TOPIC_POLL_MS = 1000;

export interface PoolState {
  view: LoanView | null;
  error: string | null;
  loading: boolean;
}

/** Polls one loan every {@link POOL_POLL_MS}. A failed read keeps the last good view and reports the error. */
export function useLoan(dep: Deployment | null, loanId: string | null, intervalMs = POOL_POLL_MS): PoolState {
  const [state, setState] = useState<PoolState>({ view: null, error: null, loading: Boolean(dep && loanId) });
  const client = useMemo<ReadClient | null>(
    () =>
      dep
        ? (createPublicClient({ chain: hederaTestnet, transport: http(dep.rpcUrl) }) as unknown as ReadClient)
        : null,
    [dep],
  );

  useEffect(() => {
    if (!dep || !loanId || !client) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const view = await readLoanView(client, dep, loanId);
        if (!stopped) setState({ view, error: null, loading: false });
      } catch (err) {
        if (!stopped) {
          const message = err instanceof Error ? err.message : 'Could not read the pool';
          setState((s) => ({ view: s.view, error: message, loading: false }));
        }
      }
      if (!stopped) timer = setTimeout(tick, intervalMs);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [dep, loanId, client, intervalMs]);

  return dep && loanId ? state : { view: null, error: null, loading: false };
}

/** Follows the Bid_Topic through the mirror node and folds messages into {@link StreamState}. */
export function useBidStream(dep: Deployment | null, intervalMs = TOPIC_POLL_MS): { stream: StreamState; error: string | null } {
  const [stream, setStream] = useState<StreamState>(EMPTY_STREAM);
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef(stream);

  useEffect(() => {
    if (!dep) return;
    const controller = new AbortController();
    void pollTopic(
      dep.bidTopicId,
      (received) => {
        streamRef.current = applyMessage(streamRef.current, received);
        setStream(streamRef.current);
        setError(null);
      },
      {
        baseUrl: dep.mirrorUrl,
        // Only the last 10 minutes: older rounds are over, and this keeps page load light.
        afterTimestamp: `${Math.floor(Date.now() / 1000) - 600}.000000000`,
        intervalMs,
        signal: controller.signal,
        onError: (err) => setError(err instanceof Error ? err.message : 'Mirror node unreachable'),
      },
    );
    return () => controller.abort();
  }, [dep, intervalMs]);

  return { stream, error };
}

/**
 * A {@link MaydaySource} backed by the Bid_Topic, so the Call_Screen rings within about 3 s of the
 * Mayday reaching consensus (Req 9.1). Maydays older than `lookbackSec` do not ring on page load.
 */
export function useMirrorMaydaySource(dep: Deployment | null, loanId: string | null, lookbackSec = 120): MaydaySource | null {
  const { stream } = useBidStream(dep, 1500);
  const latest = loanId ? latestMaydayForLoan(stream, loanId) : null;
  const latestRef = useRef(latest);
  const listeners = useRef(new Set<(c: import('../voice/types').IncomingCall) => void>());
  const lookback = useRef(lookbackSec);

  useEffect(() => {
    latestRef.current = latest;
    if (!latest) return;
    if (latest.call.endTime * 1000 < Date.now() - lookback.current * 1000) return;
    for (const l of [...listeners.current]) l(latest.call);
  }, [latest]);

  return useMemo<MaydaySource | null>(() => {
    if (!dep || !loanId) return null;
    return {
      subscribe(onMayday) {
        listeners.current.add(onMayday);
        const current = latestRef.current;
        if (current && current.call.endTime * 1000 >= Date.now() - lookback.current * 1000) onMayday(current.call);
        return () => {
          listeners.current.delete(onMayday);
        };
      },
    };
  }, [dep, loanId]);
}
