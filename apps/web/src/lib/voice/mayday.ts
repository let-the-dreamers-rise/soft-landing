/**
 * Mayday plumbing for the Call_Screen (Req 9.1). The live source is the
 * HCS mirror-node poller on the Bid_Topic (task 9.2); it implements
 * {@link MaydaySource}. This module holds the pure rules and an in-memory
 * source for the lab and tests.
 */
import type { IncomingCall, MaydaySource } from './types';

/**
 * A Mayday stops ringing once its round is fully over: the 30 s round has
 * ended, the 60 s Reveal_Window and the 30 s Consent_Window have passed.
 */
export const MAYDAY_LIVE_AFTER_END_S = 90;

/** True while a Mayday's round can still be acted on, so an old message never rings on page load. */
export function isLiveMayday(call: IncomingCall, nowMs: number): boolean {
  return Number.isFinite(call.endTime) && nowMs < (call.endTime + MAYDAY_LIVE_AFTER_END_S) * 1000;
}

/** Milliseconds until `call` stops being live (0 if it already has). */
export function msUntilStale(call: IncomingCall, nowMs: number): number {
  return Math.max(0, (call.endTime + MAYDAY_LIVE_AFTER_END_S) * 1000 - nowMs);
}

export interface ManualMaydaySource extends MaydaySource {
  /** Delivers a Mayday to every subscriber, as the mirror-node poller will. */
  emit(call: IncomingCall): void;
}

/** In-memory source: the lab's "Simulate Mayday" button and tests use it. */
export function createManualMaydaySource(): ManualMaydaySource {
  const listeners = new Set<(call: IncomingCall) => void>();
  return {
    subscribe(onMayday) {
      listeners.add(onMayday);
      return () => {
        listeners.delete(onMayday);
      };
    },
    emit(call) {
      for (const l of [...listeners]) l(call);
    },
  };
}
