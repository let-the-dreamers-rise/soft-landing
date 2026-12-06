'use client';

/**
 * The app's wallet: either a test wallet that lives in this browser (no extension, no pop-ups) or the
 * visitor's own EVM wallet (MetaMask, Rabby, HashPack EVM) through window.ethereum. Both sign on
 * Hedera testnet only. The test wallet's key never leaves the browser; the visitor can export it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPublicClient, createWalletClient, http, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { HEDERA_TESTNET_RPC_URL, hederaTestnet } from '../chain';
import { connectWallet, getHederaWalletClient, getInjectedProvider, switchToHederaTestnet } from '../wallet';

const KEY_STORE = 'soft-landing:app-wallet:v1';
const KIND_STORE = 'soft-landing:app-wallet-kind:v1';

export type WalletKind = 'test' | 'injected';

export interface AppWallet {
  ready: boolean;
  kind: WalletKind | null;
  address: Address | null;
  hasInjected: boolean;
  createTestWallet: () => Address;
  importTestWallet: (pk: string) => Address;
  connectInjected: () => Promise<void>;
  disconnect: () => void;
  exportKey: () => Hex | null;
  /** A signer for Hedera testnet, fresh for every write. */
  signer: () => Promise<WalletClient>;
}

export const publicClient: PublicClient = createPublicClient({ chain: hederaTestnet, transport: http(HEDERA_TESTNET_RPC_URL) }) as PublicClient;

const Ctx = createContext<AppWallet | null>(null);

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // private mode: the wallet lasts for this tab only
  }
}

export function AppWalletProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [kind, setKind] = useState<WalletKind | null>(null);
  const [address, setAddress] = useState<Address | null>(null);
  const [pk, setPk] = useState<Hex | null>(null);
  const [hasInjected, setHasInjected] = useState(false);

  useEffect(() => {
    // Hydrate from browser-only state (localStorage, window.ethereum) after mount, so the server render matches.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasInjected(Boolean(getInjectedProvider()));
    const storedKind = read(KIND_STORE) as WalletKind | null;
    const storedPk = read(KEY_STORE) as Hex | null;
    if (storedKind === 'test' && storedPk && /^0x[0-9a-fA-F]{64}$/.test(storedPk)) {
      setPk(storedPk);
      setKind('test');
      setAddress(privateKeyToAccount(storedPk).address);
      setReady(true);
      return;
    }
    if (storedKind === 'injected') {
      const provider = getInjectedProvider();
      if (provider) {
        provider
          .request({ method: 'eth_accounts' })
          .then((accts) => {
            const a = Array.isArray(accts) ? (accts[0] as Address | undefined) : undefined;
            if (a) {
              setKind('injected');
              setAddress(a);
            }
          })
          .catch(() => undefined)
          .finally(() => setReady(true));
        const onAccounts = (accts: unknown) => {
          const a = Array.isArray(accts) ? (accts[0] as Address | undefined) : undefined;
          setAddress(a ?? null);
          if (!a) setKind(null);
        };
        provider.on('accountsChanged', onAccounts);
        return () => provider.removeListener('accountsChanged', onAccounts);
      }
    }
    setReady(true);
  }, []);

  const adoptKey = useCallback((key: Hex) => {
    write(KEY_STORE, key);
    write(KIND_STORE, 'test');
    setPk(key);
    setKind('test');
    const a = privateKeyToAccount(key).address;
    setAddress(a);
    return a;
  }, []);

  const createTestWallet = useCallback(() => {
    const existing = read(KEY_STORE) as Hex | null;
    return adoptKey(existing && /^0x[0-9a-fA-F]{64}$/.test(existing) ? existing : generatePrivateKey());
  }, [adoptKey]);

  const importTestWallet = useCallback(
    (raw: string) => {
      const key = (raw.trim().startsWith('0x') ? raw.trim() : `0x${raw.trim()}`) as Hex;
      if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('That is not a 32-byte hex private key.');
      return adoptKey(key);
    },
    [adoptKey],
  );

  const connectInjected = useCallback(async () => {
    await connectWallet();
    await switchToHederaTestnet().catch(() => undefined);
    const provider = getInjectedProvider();
    const accts = provider ? await provider.request({ method: 'eth_accounts' }) : [];
    const a = Array.isArray(accts) ? (accts[0] as Address | undefined) : undefined;
    if (!a) throw new Error('No account was shared by the wallet.');
    write(KIND_STORE, 'injected');
    setKind('injected');
    setAddress(a);
  }, []);

  const disconnect = useCallback(() => {
    write(KIND_STORE, null);
    setKind(null);
    setAddress(null);
    // The test key stays stored so "Use test wallet" brings the same account and loans back.
  }, []);

  const exportKey = useCallback(() => (kind === 'test' ? pk : null), [kind, pk]);

  const signer = useCallback(async (): Promise<WalletClient> => {
    if (kind === 'test' && pk) {
      return createWalletClient({ account: privateKeyToAccount(pk), chain: hederaTestnet, transport: http(HEDERA_TESTNET_RPC_URL) });
    }
    if (kind === 'injected') return (await getHederaWalletClient()) as unknown as WalletClient;
    throw new Error('Connect a wallet first.');
  }, [kind, pk]);

  const value = useMemo<AppWallet>(
    () => ({ ready, kind, address, hasInjected, createTestWallet, importTestWallet, connectInjected, disconnect, exportKey, signer }),
    [ready, kind, address, hasInjected, createTestWallet, importTestWallet, connectInjected, disconnect, exportKey, signer],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppWallet(): AppWallet {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppWallet must be used inside AppWalletProvider');
  return v;
}
