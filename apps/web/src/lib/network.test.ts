import { describe, expect, it } from 'vitest';
import {
  UNKNOWN_SNAPSHOT,
  WrongNetworkError,
  assertHederaTestnet,
  blockedReason,
  canWrite,
  deriveStatus,
  parseChainId,
  type Address,
  type NetworkSnapshot,
} from './network';
import { isUserRejection } from './wallet';

const ACCOUNT: Address = '0x00000000000000000000000000000000000004d2';

function snap(status: NetworkSnapshot['status'], chainId: number | null, account: Address | null): NetworkSnapshot {
  return { status, chainId, account };
}

describe('parseChainId', () => {
  it('parses EIP-1193 hex chain ids', () => {
    expect(parseChainId('0x128')).toBe(296);
    expect(parseChainId('0X1')).toBe(1);
  });
  it('accepts decimal strings and numbers some wallets send', () => {
    expect(parseChainId('296')).toBe(296);
    expect(parseChainId(296)).toBe(296);
  });
  it('rejects junk, zero and non-integers', () => {
    for (const raw of [null, undefined, '', '0x', 'hedera', '0x0', 0, -296, 2.5, {}, '12abc']) {
      expect(parseChainId(raw)).toBeNull();
    }
  });
});

describe('deriveStatus (Requirement 21.2)', () => {
  it('is ready only with a provider, an account and chain 296', () => {
    expect(deriveStatus({ hasProvider: true, chainId: 296, account: ACCOUNT })).toBe('ready');
  });
  it('reports a missing wallet first', () => {
    expect(deriveStatus({ hasProvider: false, chainId: 296, account: ACCOUNT })).toBe('no-provider');
  });
  it('asks to connect before checking the chain', () => {
    expect(deriveStatus({ hasProvider: true, chainId: 1, account: null })).toBe('disconnected');
  });
  it('flags other chains and fails closed on an unreadable chain', () => {
    expect(deriveStatus({ hasProvider: true, chainId: 1, account: ACCOUNT })).toBe('wrong-network');
    expect(deriveStatus({ hasProvider: true, chainId: 295, account: ACCOUNT })).toBe('wrong-network');
    expect(deriveStatus({ hasProvider: true, chainId: null, account: ACCOUNT })).toBe('wrong-network');
  });
});

describe('canWrite', () => {
  it('allows writes only in the ready state on chain 296', () => {
    expect(canWrite(snap('ready', 296, ACCOUNT))).toBe(true);
    expect(canWrite(UNKNOWN_SNAPSHOT)).toBe(false);
    expect(canWrite(snap('wrong-network', 1, ACCOUNT))).toBe(false);
    expect(canWrite(snap('disconnected', 296, null))).toBe(false);
  });
  it('does not trust an inconsistent snapshot', () => {
    expect(canWrite(snap('ready', 1, ACCOUNT))).toBe(false);
    expect(canWrite(snap('ready', 296, null))).toBe(false);
  });
});

describe('assertHederaTestnet', () => {
  it('passes on 296 and throws WrongNetworkError elsewhere', () => {
    expect(() => assertHederaTestnet(296)).not.toThrow();
    expect(() => assertHederaTestnet(1)).toThrow(WrongNetworkError);
    expect(() => assertHederaTestnet(null)).toThrow(/chain 296/);
  });
});

describe('blockedReason', () => {
  it('names the current chain and the target chain', () => {
    expect(blockedReason(snap('wrong-network', 11155111, ACCOUNT))).toContain('chain 11155111');
    expect(blockedReason(snap('wrong-network', 11155111, ACCOUNT))).toContain('chain 296');
  });
  it('is null when writes are allowed', () => {
    expect(blockedReason(snap('ready', 296, ACCOUNT))).toBeNull();
  });
});

describe('isUserRejection', () => {
  it('finds EIP-1193 code 4001 directly or in a cause chain', () => {
    expect(isUserRejection({ code: 4001 })).toBe(true);
    expect(isUserRejection({ code: -32603, cause: { cause: { code: 4001 } } })).toBe(true);
    expect(isUserRejection({ code: 4902 })).toBe(false);
    expect(isUserRejection(null)).toBe(false);
  });
});
