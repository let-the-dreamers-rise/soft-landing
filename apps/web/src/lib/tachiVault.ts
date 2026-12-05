/**
 * Read-only view of the RescueVault on Tachi Bitcoin Signet for the Cockpit_UI (Requirement 26.10, task 16.4).
 * Reads go to the Tachi Signet RPC through `@tachibtc/tachi-sdk-ts`. The panel sends no transactions: Tachi
 * transactions are BIP-340 signed, which EVM browser wallets cannot do, so every RescueVault write is made by
 * the Vault_Agent (services/src/tachi) and only ever on Tachi Signet.
 */
import {
  decodeErrorResult,
  decodeEventLog,
  decodeFunctionResult,
  encodeFunctionData,
  isAddress,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';

export const TACHI_SIGNET_RPC_URL = 'https://rpc-signet.tachibtc.com';
export const TACHISCAN_URL = 'https://signet.tachibtcscan.com';
export const TACHI_SIGNET_CHAIN_ID = 1_413_695_561;
export const VAULT_COLLATERAL_LABEL = 'Test tBTC on Tachi Signet';

export const vaultAbi = parseAbi([
  'struct Mandate { address agent; uint8 allowedActions; uint256 perActionLimit; uint256 dailyLimit; address[4] allowedDestinations; }',
  'function getMandate(address borrower) view returns (Mandate)',
  'function vaultBalance(address borrower) view returns (uint256)',
  'function movedInWindow(address borrower) view returns (uint256)',
  'event ActionExecuted(address indexed borrower, uint8 indexed actionType, uint256 amount, address indexed destination, uint256 movedInWindow, bytes32 reasonHash)',
  'error NotAgent(address caller)',
  'error ActionNotAllowed(uint8 actionType)',
  'error DestinationNotAllowed(address destination)',
  'error ZeroAmount()',
  'error ExceedsPerActionLimit(uint256 amount, uint256 limit)',
  'error InsufficientVaultBalance(uint256 balance, uint256 amount)',
  'error ExceedsDailyLimit(uint256 movedInWindow, uint256 amount, uint256 limit)',
  'error TooManyActionsInWindow()',
]);

const ZERO = '0x0000000000000000000000000000000000000000';

export const tachiscanTx = (hash: string) => `${TACHISCAN_URL}/tx/${hash.replace(/^0x/, '')}`;
export const tachiscanAddress = (a: string) => `${TACHISCAN_URL}/address/${a}`;

export type TachiVaultConfig = { vault: Address; borrower: Address; allowedTx: string | null; rejectedTx: string | null };

const HASH_RE = /^(0x)?[0-9a-fA-F]{64}$/;

export function readTachiConfig(env: Record<string, string | undefined>): TachiVaultConfig | null {
  const vault = env['NEXT_PUBLIC_TACHI_RESCUE_VAULT'];
  const borrower = env['NEXT_PUBLIC_TACHI_BORROWER'];
  if (!vault || !borrower || !isAddress(vault, { strict: false }) || !isAddress(borrower, { strict: false })) return null;
  const hash = (v: string | undefined) => (v && HASH_RE.test(v) ? v : null);
  return {
    vault: vault as Address,
    borrower: borrower as Address,
    allowedTx: hash(env['NEXT_PUBLIC_TACHI_ALLOWED_TX']),
    rejectedTx: hash(env['NEXT_PUBLIC_TACHI_REJECTED_TX']),
  };
}

export type MandateView = {
  agent: Address;
  actions: string[];
  perActionLimit: bigint;
  dailyLimit: bigint;
  destinations: Address[];
};

export function mandateView(m: {
  agent: Address;
  allowedActions: number;
  perActionLimit: bigint;
  dailyLimit: bigint;
  allowedDestinations: readonly Address[];
}): MandateView {
  const actions: string[] = [];
  if (m.allowedActions & 1) actions.push('top_up');
  if (m.allowedActions & 2) actions.push('rebalance');
  return {
    agent: m.agent,
    actions,
    perActionLimit: m.perActionLimit,
    dailyLimit: m.dailyLimit,
    destinations: m.allowedDestinations.filter((d) => d.toLowerCase() !== ZERO),
  };
}

export type Receipt = { status: 0 | 1; gas_used: number; logs: { address: string; topics: string[]; data: string }[]; return_data?: string; error?: string };

export type ActionView =
  | { kind: 'allowed'; action: string; amount: bigint; destination: Address; movedInWindow: bigint; gasUsed: number }
  | { kind: 'rejected'; limit: string; detail: string; gasUsed: number };

const LIMIT_NAMES: Record<string, string> = {
  NotAgent: 'caller check (not the Vault_Agent)',
  ActionNotAllowed: 'action-type limit',
  DestinationNotAllowed: 'destination limit',
  ZeroAmount: 'zero-amount check',
  ExceedsPerActionLimit: 'per-action limit',
  InsufficientVaultBalance: 'vault balance limit',
  ExceedsDailyLimit: '24-hour limit',
  TooManyActionsInWindow: '24-hour action count',
};

/** Describes an executed or rejected RescueVault action from its Tachi receipt. */
export function actionView(r: Receipt, formatWad: (v: bigint) => string): ActionView {
  if (r.status === 1) {
    for (const log of r.logs) {
      try {
        const ev = decodeEventLog({ abi: vaultAbi, data: log.data as Hex, topics: log.topics as [Hex, ...Hex[]] });
        if (ev.eventName === 'ActionExecuted') {
          return {
            kind: 'allowed',
            action: ev.args.actionType === 0 ? 'top_up' : 'rebalance',
            amount: ev.args.amount,
            destination: ev.args.destination,
            movedInWindow: ev.args.movedInWindow,
            gasUsed: r.gas_used,
          };
        }
      } catch {
        /* another contract's log */
      }
    }
    throw new Error('receipt succeeded but holds no ActionExecuted event');
  }
  const raw = (r.return_data ?? '').replace(/^0x/, '');
  if (raw.length >= 8) {
    try {
      const err = decodeErrorResult({ abi: vaultAbi, data: `0x${raw}` });
      const a = (err.args ?? []) as readonly unknown[];
      const detail =
        err.errorName === 'ExceedsPerActionLimit'
          ? overLimit(a[0] as bigint, a[1] as bigint, formatWad)
          : err.errorName === 'ExceedsDailyLimit'
            ? `${formatWad(a[0] as bigint)} already moved + ${formatWad(a[1] as bigint)} asked, limit ${formatWad(a[2] as bigint)}`
            : err.errorName;
      return { kind: 'rejected', limit: LIMIT_NAMES[err.errorName] ?? err.errorName, detail, gasUsed: r.gas_used };
    } catch {
      /* fall through */
    }
  }
  const named = Object.keys(LIMIT_NAMES).find((k) => r.error?.includes(k));
  return { kind: 'rejected', limit: named ? LIMIT_NAMES[named]! : 'reverted', detail: r.error ?? 'reverted', gasUsed: r.gas_used };
}

/** sked 1 wei more than the 2.0000 tBTC limit: tiny overshoots are shown in wei so they never read as equal. */
export function overLimit(amount: bigint, limit: bigint, formatWad: (v: bigint) => string): string {
  const over = amount - limit;
  const text = over < 10n ** 14n ? `${over} wei` : formatWad(over);
  return `asked ${text} more than the ${formatWad(limit)} limit`;
}

export const calldata = {
  getMandate: (b: Address) => encodeFunctionData({ abi: vaultAbi, functionName: 'getMandate', args: [b] }),
  vaultBalance: (b: Address) => encodeFunctionData({ abi: vaultAbi, functionName: 'vaultBalance', args: [b] }),
  movedInWindow: (b: Address) => encodeFunctionData({ abi: vaultAbi, functionName: 'movedInWindow', args: [b] }),
};

export const decode = {
  getMandate: (d: Hex) => decodeFunctionResult({ abi: vaultAbi, functionName: 'getMandate', data: d }),
  vaultBalance: (d: Hex) => decodeFunctionResult({ abi: vaultAbi, functionName: 'vaultBalance', data: d }),
  movedInWindow: (d: Hex) => decodeFunctionResult({ abi: vaultAbi, functionName: 'movedInWindow', data: d }),
};
