import { zeroAddress, type Address } from 'viem';
import type { Mandate } from '@/lib/app/data';

export type PresetId = 'autopilot' | 'ask' | 'cheapest';

export const PRESETS: { id: PresetId; title: string; text: string; fee: number; target: number; auto: boolean }[] = [
  { id: 'autopilot', title: 'Autopilot', text: 'Best bid under 3 % lands on its own. Nothing to click.', fee: 300, target: 1.3, auto: true },
  { id: 'ask', title: 'Ask me first', text: 'You accept the winning bid yourself, within 30 seconds.', fee: 300, target: 1.3, auto: false },
  { id: 'cheapest', title: 'Cheapest only', text: 'Only bids under 1 %. Fewer agents qualify.', fee: 100, target: 1.25, auto: true },
];

const toWadHf = (x: number) => BigInt(Math.round(x * 100)) * 10n ** 16n;

/** Auto-accept applies at or below this HF; crashes in the stress test land at 1.03. */
export const AUTO_ACCEPT_HF = 104n * 10n ** 16n;

export function mandateFrom(p: { fee: number; target: number; auto: boolean; delegate?: Address }): Mandate {
  return {
    maxRescueFeeBps: p.fee,
    targetHF: toWadHf(p.target),
    autoAccept: p.auto,
    autoAcceptHF: p.auto ? AUTO_ACCEPT_HF : 0n,
    delegate: p.delegate ?? zeroAddress,
    perCommandTopUp: 0n,
  };
}

export function presetOf(m: Mandate): PresetId | null {
  for (const p of PRESETS) {
    if (m.maxRescueFeeBps === p.fee && m.targetHF === toWadHf(p.target) && m.autoAccept === p.auto) return p.id;
  }
  return null;
}
