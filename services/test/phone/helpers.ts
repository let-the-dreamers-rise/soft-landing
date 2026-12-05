/** Test helpers for the phone agent: loan snapshots, a fake executor and a recording relay. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CallEffect, CallExecutor, ExecutionResult, LoanSnapshot } from '@soft-landing/core/voice/types';
import { createBrain, type Brain } from '../../src/phone/brain.js';
import { CallLog } from '../../src/phone/callLog.js';
import type { RelayOut } from '../../src/phone/relayProtocol.js';

export const WAD = 10n ** 18n;
export const AGENT = '0x00000000000000000000000000000000000a6e17';
export const BORROWER = '0x00000000000000000000000000000000000b0b00';
export const NOW = 1_796_500_000_000;

export const FIXTURES = JSON.parse(
  readFileSync(fileURLToPath(new URL('./fixtures/relay-messages.json', import.meta.url)), 'utf8'),
) as Record<string, unknown>;

export const frame = (name: string): string => JSON.stringify(FIXTURES[name]);

/** A judge-style loan at HF 1.03 with 0.05 tBTC per command and 0.2 tBTC reserve. */
export function snapshot(over: Partial<LoanSnapshot> = {}): LoanSnapshot {
  return {
    loanId: '7',
    price: 61_100n * WAD,
    hf: 103n * 10n ** 16n,
    collateral: WAD,
    debt: 47_456n * WAD,
    maxBonusBps: 1000,
    ltWad: 8n * 10n ** 17n,
    priceSimulated: true,
    crashSimulation: true,
    mandate: { perCommandTopUp: 5n * 10n ** 16n, reserveRemaining: 2n * 10n ** 17n, delegate: AGENT },
    borrower: BORROWER,
    sender: AGENT,
    ...over,
  };
}

export const consentRound = (nowMs = NOW): Pick<LoanSnapshot, 'round' | 'winner'> => ({
  round: { id: '5', phase: 'consent', endTime: Math.floor(nowMs / 1000) - 70, sealedCount: 3, drandRound: 18_000_000 },
  winner: { agentName: 'Undercutter', feeBps: 210, savingsEstimate: 3_700n * WAD },
});

export const biddingRound = (sealed: number, nowMs = NOW): Pick<LoanSnapshot, 'round'> => ({
  round: { id: '5', phase: 'bidding', endTime: Math.floor(nowMs / 1000) + 24, sealedCount: sealed, drandRound: 18_000_000 },
});

export class FakeExecutor implements CallExecutor {
  readonly executed: Extract<CallEffect, { type: 'execute' }>[] = [];
  readonly walletRequests: Extract<CallEffect, { type: 'walletSign' }>[] = [];
  constructor(private readonly result: () => ExecutionResult = () => ({ ok: true, txId: '0xfeed', hashscanUrl: 'https://hashscan.io/testnet/transaction/0xfeed' })) {}
  async execute(effect: Extract<CallEffect, { type: 'execute' }>): Promise<ExecutionResult> {
    this.executed.push(effect);
    return this.result();
  }
  async requestWalletSignature(effect: Extract<CallEffect, { type: 'walletSign' }>): Promise<ExecutionResult> {
    this.walletRequests.push(effect);
    return { ok: false, reason: 'the phone cannot sign with the wallet' };
  }
}

export function relayRecorder() {
  const sent: RelayOut[] = [];
  const said = () => sent.filter((m): m is Extract<RelayOut, { type: 'text' }> => m.type === 'text').map((m) => m.token);
  return { sent, said, send: (m: RelayOut) => sent.push(m) };
}

export const templateBrain = (): Brain => createBrain({});

export function quietLog(): CallLog {
  return new CallLog({ submit: null, now: () => NOW, log: () => {} });
}
