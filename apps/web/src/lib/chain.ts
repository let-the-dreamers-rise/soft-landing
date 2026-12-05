import { defineChain } from 'viem';

/** Hedera testnet EVM chain id. Every Soft Landing write goes here and nowhere else. */
export const HEDERA_TESTNET_CHAIN_ID = 296;

export const HEDERA_TESTNET_RPC_URL = 'https://testnet.hashio.io/api';
export const HASHSCAN_TESTNET_URL = 'https://hashscan.io/testnet';

/**
 * Pinned explicitly (instead of importing viem's preset) so the RPC relay and explorer
 * the UI offers to wallets are exactly the ones in the project steering.
 */
export const hederaTestnet = defineChain({
  id: HEDERA_TESTNET_CHAIN_ID,
  name: 'Hedera Testnet',
  // The JSON-RPC relay reports balances in weibars (18 decimals).
  nativeCurrency: { name: 'HBAR', symbol: 'HBAR', decimals: 18 },
  rpcUrls: { default: { http: [HEDERA_TESTNET_RPC_URL] } },
  blockExplorers: { default: { name: 'HashScan', url: HASHSCAN_TESTNET_URL } },
  testnet: true,
});
