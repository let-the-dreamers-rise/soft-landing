import { HEDERA_TESTNET_CHAIN_ID } from './chain';

/**
 * Pure wallet-network state. No browser APIs here, so the write gate is unit-testable.
 *
 * - unknown: before hydration or before the first provider read
 * - no-provider: no injected EIP-1193 wallet (window.ethereum)
 * - disconnected: wallet present, no authorised account
 * - wrong-network: account present, chain is not Hedera testnet (or could not be read)
 * - ready: account present on chain 296; the only state that allows writes
 */
export type NetworkStatus = 'unknown' | 'no-provider' | 'disconnected' | 'wrong-network' | 'ready';

export type Address = `0x${string}`;

export interface NetworkSnapshot {
  readonly status: NetworkStatus;
  readonly chainId: number | null;
  readonly account: Address | null;
}

export const UNKNOWN_SNAPSHOT: NetworkSnapshot = Object.freeze({
  status: 'unknown',
  chainId: null,
  account: null,
});

/** Parses an EIP-1193 chain id (hex string per spec; some wallets send decimal strings or numbers). */
export function parseChainId(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  let n: number;
  if (/^0x[0-9a-f]+$/i.test(s)) n = Number.parseInt(s, 16);
  else if (/^[0-9]+$/.test(s)) n = Number.parseInt(s, 10);
  else return null;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function deriveStatus(input: {
  hasProvider: boolean;
  chainId: number | null;
  account: Address | null;
}): NetworkStatus {
  if (!input.hasProvider) return 'no-provider';
  if (!input.account) return 'disconnected';
  // Fail closed: an unreadable chain id counts as the wrong network.
  if (input.chainId !== HEDERA_TESTNET_CHAIN_ID) return 'wrong-network';
  return 'ready';
}

export function canWrite(snapshot: NetworkSnapshot): boolean {
  return snapshot.status === 'ready' && snapshot.chainId === HEDERA_TESTNET_CHAIN_ID && snapshot.account !== null;
}

export class WrongNetworkError extends Error {
  readonly chainId: number | null;
  constructor(chainId: number | null) {
    super(
      chainId === null
        ? 'Wallet network unknown. Switch to Hedera testnet (chain 296) to continue.'
        : `Wallet is on chain ${chainId}. Switch to Hedera testnet (chain 296) to continue.`,
    );
    this.name = 'WrongNetworkError';
    this.chainId = chainId;
  }
}

/** Throws unless the chain id is Hedera testnet. Call with a fresh chain read right before every write. */
export function assertHederaTestnet(chainId: number | null): asserts chainId is typeof HEDERA_TESTNET_CHAIN_ID {
  if (chainId !== HEDERA_TESTNET_CHAIN_ID) throw new WrongNetworkError(chainId);
}

/** Human copy for each blocked state, shared by the header status and NetworkGuard. */
export function blockedReason(snapshot: NetworkSnapshot): string | null {
  switch (snapshot.status) {
    case 'ready':
      return null;
    case 'unknown':
      return 'Checking your wallet.';
    case 'no-provider':
      return 'No browser wallet found. Install MetaMask or another EVM wallet to sign on Hedera testnet.';
    case 'disconnected':
      return 'Connect a wallet to sign on Hedera testnet.';
    case 'wrong-network':
      return snapshot.chainId === null
        ? 'Your wallet network is unknown. Switch to Hedera testnet (chain 296).'
        : `Your wallet is on chain ${snapshot.chainId}. Switch to Hedera testnet (chain 296).`;
  }
}

export function shortAddress(address: Address): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
