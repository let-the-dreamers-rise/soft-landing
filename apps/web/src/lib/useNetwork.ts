'use client';

import { useSyncExternalStore } from 'react';
import type { NetworkSnapshot } from './network';
import { getNetworkSnapshot, getServerNetworkSnapshot, subscribeNetwork } from './wallet';

/** Live wallet network state, shared across the app. Starts as 'unknown' on the server. */
export function useNetwork(): NetworkSnapshot {
  return useSyncExternalStore(subscribeNetwork, getNetworkSnapshot, getServerNetworkSnapshot);
}
