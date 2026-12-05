import { createWalletClient, custom, getAddress, isAddress, type EIP1193Provider } from 'viem';
import { HEDERA_TESTNET_CHAIN_ID, hederaTestnet } from './chain';
import {
  UNKNOWN_SNAPSHOT,
  assertHederaTestnet,
  deriveStatus,
  parseChainId,
  type Address,
  type NetworkSnapshot,
} from './network';

/**
 * Browser wallet store built on window.ethereum (EIP-1193) and viem. No wallet-kit dependency.
 * One module-level store, so the header status and every NetworkGuard see the same state.
 */

type Listener = () => void;

const listeners = new Set<Listener>();
let snapshot: NetworkSnapshot = UNKNOWN_SNAPSHOT;
let started = false;
let attached: EIP1193Provider | null = null;

export function getInjectedProvider(): EIP1193Provider | null {
  if (typeof window === 'undefined') return null;
  return (window as Window & { ethereum?: EIP1193Provider }).ethereum ?? null;
}

function requireProvider(): EIP1193Provider {
  const provider = getInjectedProvider();
  if (!provider) throw new Error('No browser wallet found. Install an EVM wallet to sign on Hedera testnet.');
  return provider;
}

function firstAccount(raw: unknown): Address | null {
  if (!Array.isArray(raw)) return null;
  const first: unknown = raw[0];
  return typeof first === 'string' && isAddress(first, { strict: false }) ? getAddress(first) : null;
}

function publish(input: { hasProvider: boolean; chainId: number | null; account: Address | null }): void {
  const status = deriveStatus(input);
  if (status === snapshot.status && input.chainId === snapshot.chainId && input.account === snapshot.account) return;
  snapshot = Object.freeze({ status, chainId: input.chainId, account: input.account });
  for (const listener of listeners) listener();
}

/** Re-reads chain and account from the wallet without prompting the user. */
export async function refreshNetwork(): Promise<void> {
  const provider = getInjectedProvider();
  if (!provider) {
    publish({ hasProvider: false, chainId: null, account: null });
    return;
  }
  attach(provider);
  const [rawChain, rawAccounts] = await Promise.all([
    provider.request({ method: 'eth_chainId' }).catch(() => null),
    provider.request({ method: 'eth_accounts' }).catch(() => []),
  ]);
  publish({ hasProvider: true, chainId: parseChainId(rawChain), account: firstAccount(rawAccounts) });
}

const onProviderEvent = () => void refreshNetwork();
const onVisibility = () => {
  if (document.visibilityState === 'visible') void refreshNetwork();
};

function attach(provider: EIP1193Provider): void {
  if (attached === provider) return;
  if (attached) {
    attached.removeListener('chainChanged', onProviderEvent);
    attached.removeListener('accountsChanged', onProviderEvent);
    attached.removeListener('disconnect', onProviderEvent);
  }
  provider.on('chainChanged', onProviderEvent);
  provider.on('accountsChanged', onProviderEvent);
  provider.on('disconnect', onProviderEvent);
  attached = provider;
}

function start(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  // Some wallets inject window.ethereum after load and announce it with this event.
  window.addEventListener('ethereum#initialized', onProviderEvent, { once: true });
  // Not every wallet emits chainChanged reliably; re-check when the tab comes back.
  document.addEventListener('visibilitychange', onVisibility);
  void refreshNetwork();
}

export function subscribeNetwork(listener: Listener): () => void {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
  };
}

export function getNetworkSnapshot(): NetworkSnapshot {
  return snapshot;
}

export function getServerNetworkSnapshot(): NetworkSnapshot {
  return UNKNOWN_SNAPSHOT;
}

export function isUserRejection(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; current && depth < 6; depth += 1) {
    if (typeof current === 'object' && 'code' in current && (current as { code: unknown }).code === 4001) return true;
    current = typeof current === 'object' && 'cause' in current ? (current as { cause: unknown }).cause : null;
  }
  return false;
}

function walletClient(provider: EIP1193Provider) {
  return createWalletClient({ chain: hederaTestnet, transport: custom(provider) });
}

export async function connectWallet(): Promise<void> {
  await walletClient(requireProvider()).requestAddresses();
  await refreshNetwork();
}

/** Asks the wallet to switch to chain 296, adding the network first if the wallet does not know it. */
export async function switchToHederaTestnet(): Promise<void> {
  const client = walletClient(requireProvider());
  try {
    await client.switchChain({ id: HEDERA_TESTNET_CHAIN_ID });
  } catch (err) {
    if (isUserRejection(err)) throw err;
    // 4902 (unknown chain) and wallet-specific variants: add Hedera testnet, then switch.
    await client.addChain({ chain: hederaTestnet });
    await client.switchChain({ id: HEDERA_TESTNET_CHAIN_ID }).catch(() => undefined);
  }
  await refreshNetwork();
}

/**
 * The only way UI code should obtain a signer. Reads the chain fresh from the wallet at call
 * time and throws WrongNetworkError unless it is Hedera testnet, so a stale UI state can
 * never send a write to another network.
 */
export async function getHederaWalletClient() {
  const provider = requireProvider();
  const probe = walletClient(provider);
  const [chainId, addresses] = await Promise.all([probe.getChainId(), probe.getAddresses()]);
  assertHederaTestnet(chainId);
  const account = addresses[0];
  if (!account) throw new Error('Connect a wallet to sign on Hedera testnet.');
  return createWalletClient({ account, chain: hederaTestnet, transport: custom(provider) });
}
