/**
 * Deterministic reply templates built from a {@link LoanSnapshot}.
 *
 * Each template returns its sentences as `facts`. The same facts are the
 * spoken fallback when the LLM fails or is slow (Req 10.7) and the only
 * material the LLM may rephrase (Req 11.10). Numbers come from `format.ts`
 * and `@soft-landing/core` hfMath, so the agent says exactly what the
 * Lending_Pool would compute.
 */
import {
  UNKNOWN_READBACK,
  collateralValue,
  formatAmount,
  liquidationSplit,
  priceDropToHF1,
  type FundMovingIntent,
  type GuardReason,
} from '@soft-landing/core';
import {
  formatBps,
  formatHf,
  formatPercentFloor,
  formatToken,
  formatUsd,
  plural,
  secondsLeft,
} from './format';
import {
  DEFAULT_FALLBACK_DISCOUNT_BPS,
  type LoanSnapshot,
  type PhraseTopic,
  type WinnerSnapshot,
} from './types';

/** The pool's liquidation threshold, 0.80. */
export const DEFAULT_LT_WAD = 8n * 10n ** 17n;

/** A template reply: its sentences, and the topic when the LLM may rephrase it. */
export interface TemplateReply {
  topic?: PhraseTopic;
  facts: string[];
  text: string;
}

function reply(facts: string[], topic?: PhraseTopic): TemplateReply {
  return { topic, facts, text: facts.join(' ') };
}

function roundSeconds(s: LoanSnapshot, nowMs: number): number {
  return s.round ? secondsLeft(s.round.endTime, nowMs) : 0;
}

/** True while bids are sealed and the round end is still ahead. */
function biddingOpen(s: LoanSnapshot, nowMs: number): boolean {
  return s.round?.phase === 'bidding' && roundSeconds(s, nowMs) > 0;
}

/** Opening summary on accept: HF and seconds left in the round (Req 9.4). */
export function openingReply(s: LoanSnapshot, nowMs: number): TemplateReply {
  const facts = [`Hi, it's your agent. Your loan's health factor is ${formatHf(s.hf)}, close to liquidation.`];
  if (biddingOpen(s, nowMs)) {
    const n = roundSeconds(s, nowMs);
    facts.push(`A rescue round is open with ${plural(n, 'second')} left, and rescuers are bidding now.`);
    facts.push('Ask me why, what the bids are, or what happens if you do nothing.');
    return reply(facts, 'opening');
  }
  if (s.round?.phase === 'consent' && s.winner) {
    return reply([...facts, ...winnerFacts(s.winner)], 'opening');
  }
  if (s.round && (s.round.phase === 'bidding' || s.round.phase === 'revealing')) {
    facts.push('The rescue round has 0 seconds left, and the sealed bids are being revealed now.');
    return reply(facts, 'opening');
  }
  facts.push('No rescue round is open right now. Ask me why, or what happens if you do nothing.');
  return reply(facts, 'opening');
}

/** Why is my loan in danger: price, HF and the drop that sets HF to 1 (Req 10.2). */
export function riskReply(s: LoanSnapshot): TemplateReply {
  const where = s.priceSimulated ? ' on the simulated testnet feed' : '';
  const facts = [`Test BTC is at ${formatUsd(s.price)}${where}.`];
  facts.push(`Your health factor is ${formatHf(s.hf)}, and liquidation starts at 1.`);
  let drop = 0;
  try {
    drop = priceDropToHF1(s.collateral, s.price, s.debt, s.ltWad ?? DEFAULT_LT_WAD);
  } catch {
    drop = 0;
  }
  if (drop > 0) facts.push(`A ${formatPercentFloor(drop)} percent price drop from here would liquidate you.`);
  else facts.push('You are already at the liquidation line, so the loan can be liquidated now.');
  return reply(facts, 'ask_risk');
}

/** Loss at Max_Bonus and refund under the sealed fallback, both labelled estimates (Req 10.3). */
export function doNothingReply(s: LoanSnapshot): TemplateReply {
  const bonus = BigInt(s.maxBonusBps);
  const discountBps = Math.min(s.fallbackDiscountBps ?? DEFAULT_FALLBACK_DISCOUNT_BPS, s.maxBonusBps);
  try {
    const atMax = liquidationSplit(s.collateral, s.price, s.debt, bonus, bonus);
    const lostValue = collateralValue(atMax.seized, s.price) - s.debt;
    const loss = lostValue > 0n ? lostValue : 0n;
    const fallback = liquidationSplit(s.collateral, s.price, s.debt, bonus, BigInt(discountBps));
    const refund = collateralValue(fallback.refund, s.price);
    return reply(
      [
        `If you do nothing and the whole loan is liquidated at the ${formatBps(s.maxBonusBps)} percent bonus, you lose about ${formatUsd(loss)}. That is an estimate.`,
        `If liquidators win our sealed fallback auction at a ${formatBps(discountBps)} percent discount, about ${formatUsd(refund)} of that comes back to you. Also an estimate.`,
      ],
      'ask_do_nothing',
    );
  } catch {
    return reply([`If the loan is liquidated, liquidators can take up to a ${formatBps(s.maxBonusBps)} percent bonus. I can't estimate the dollar amount right now.`]);
  }
}

function winnerFacts(w: WinnerSnapshot): string[] {
  return [
    `The bids are open. ${w.agentName} won with a ${formatBps(w.feeBps)} percent fee.`,
    `That saves you about ${formatUsd(w.savingsEstimate)} compared with liquidation, as an estimate.`,
    'Say land it to accept.',
  ];
}

/** Winner, fee and estimated Savings after reveal, then the ask (Req 10.5). */
export function winnerReply(s: LoanSnapshot): TemplateReply | null {
  if (s.round?.phase !== 'consent' || !s.winner) return null;
  return reply(winnerFacts(s.winner), 'winner');
}

/** What are the bids (Req 10.4). */
export function bidsReply(s: LoanSnapshot, nowMs: number): TemplateReply {
  const r = s.round;
  if (!r || r.phase === 'none') return reply(["There's no rescue round open right now."]);
  if (biddingOpen(s, nowMs)) {
    const n = roundSeconds(s, nowMs);
    if (r.sealedCount === 0) {
      return reply(
        [`No sealed bids yet. The round closes in ${plural(n, 'second')}, and nobody, including me, can read a bid before then.`],
        'ask_bids',
      );
    }
    return reply(
      [
        `${r.sealedCount === 1 ? 'One sealed bid has' : `${r.sealedCount} sealed bids have`} landed.`,
        `Nobody, including me, can read them for ${n} more ${n === 1 ? 'second' : 'seconds'}.`,
      ],
      'ask_bids',
    );
  }
  if (r.phase === 'bidding' || r.phase === 'revealing') {
    return reply(
      [`The round is closed. ${plural(r.sealedCount, 'sealed bid')} ${r.sealedCount === 1 ? 'is' : 'are'} being decrypted and revealed on chain now.`],
      'ask_bids',
    );
  }
  const winner = winnerReply(s);
  if (winner) return winner;
  if (r.phase === 'consent') return reply(['No bid beat your mandate, so there is nothing to accept.']);
  return reply(['This rescue round is closed.']);
}

/** land_it said outside the consent phase: refused before any read-back. */
export function landNotReadyReply(s: LoanSnapshot, nowMs: number): TemplateReply {
  const r = s.round;
  if (r && biddingOpen(s, nowMs)) {
    const n = roundSeconds(s, nowMs);
    return reply([`There's nothing to land yet. The bids stay sealed for ${n} more ${n === 1 ? 'second' : 'seconds'}.`]);
  }
  if (r && (r.phase === 'bidding' || r.phase === 'revealing')) {
    return reply(["There's nothing to land yet. The bids are being revealed now."]);
  }
  if (r?.phase === 'consent') return reply(["No bid beat your mandate, so there's nothing to land."]);
  return reply(["There's no rescue to accept right now. Nothing was sent."]);
}

/** Mandate_Guard refusal after confirm (Req 11.7, 11.8). */
export function guardBlockedReply(
  reason: GuardReason,
  intent: FundMovingIntent,
  s: LoanSnapshot,
  nowMs: number,
): TemplateReply {
  const amount = intent.type === 'add_collateral' ? `${formatAmount(intent.amount)} tBTC` : '';
  switch (reason) {
    case 'over_per_command':
      return reply([
        `${amount} is over your voice limit of ${formatToken(s.mandate.perCommandTopUp)} tBTC per command, so it needs a wallet signature.`,
        "I've put a signing request on your screen.",
      ]);
    case 'over_reserve':
      return reply([
        `${amount} is more than the ${formatToken(s.mandate.reserveRemaining)} tBTC left in your top-up reserve, so it needs a wallet signature.`,
        "I've put a signing request on your screen.",
      ]);
    case 'not_authorised':
      return reply(["This session isn't your agent delegate, so I can't send that. Nothing was sent."]);
    case 'invalid_amount':
      return reply(["I can't send that amount. Nothing was sent."]);
    case 'wrong_phase':
    case 'no_winner':
      return landNotReadyReply(s, nowMs);
    default:
      return reply(['Nothing was sent.']);
  }
}

export const UNKNOWN_REPLY = reply([
  UNKNOWN_READBACK,
  'You can ask why your loan is in danger, what the bids are, or what happens if you do nothing.',
]);
export const CANCELLED_REPLY = reply(['Cancelled. Nothing was sent.']);
export const NOTHING_PENDING_REPLY = reply(["There's nothing waiting for confirmation."]);
export const CANCEL_IDLE_REPLY = reply(['Okay. Nothing is pending.']);
export const BUSY_REPLY = reply(["I'm still sending the last command. Give me a second."]);
export const SENDING_REPLY = reply(['Confirmed. Sending now.']);
export const WALLET_WAIT_REPLY = reply(['Waiting for your wallet signature.']);

/** Spoken confirmation of an on-chain action and amount (Req 11.11). */
export function successReply(
  intent: FundMovingIntent,
  winner: WinnerSnapshot | null,
  after: LoanSnapshot | undefined,
  hasLink: boolean,
): TemplateReply {
  const facts: string[] = [];
  if (intent.type === 'add_collateral') {
    facts.push(`Done. I added ${formatAmount(intent.amount)} tBTC of collateral.`);
  } else if (winner) {
    facts.push(`Landed. ${winner.agentName} repaid part of your debt for a ${formatBps(winner.feeBps)} percent fee.`);
    facts.push(`Estimated savings: about ${formatUsd(winner.savingsEstimate)}.`);
  } else {
    facts.push('Landed. The rescue settled.');
  }
  if (after) facts.push(`Your health factor is now ${formatHf(after.hf)}.`);
  if (hasLink) facts.push('The HashScan link is on your screen.');
  return reply(facts);
}

/**
 * The Borrower_Refund after a Liquidation_Auction settles (Req 15.8). The tBTC amount is exact (from
 * the settlement event); the dollar value uses the current price, so it is labelled an estimate.
 */
export function refundReply(s: LoanSnapshot): TemplateReply | null {
  const l = s.liquidation;
  if (!l) return null;
  if (l.backstop) {
    return reply([
      'Your loan was liquidated by the backstop at the full 10 percent bonus, because no sealed bid was valid.',
      'No refund this time.',
    ]);
  }
  const value = collateralValue(l.refund, s.price);
  return reply([
    `Your loan was liquidated by sealed auction at a ${formatBps(l.discountBps)} percent discount.`,
    `You got back ${formatToken(l.refund)} tBTC of unused bonus, about ${formatUsd(value)} at the current${s.priceSimulated ? ' simulated' : ''} price, estimated.`,
    'The HashScan link is on your screen.',
  ]);
}

/** Longest failure reason the agent reads out. */
const MAX_REASON = 140;

/** Spoken failure with its reason (Req 11.12). */
export function failureReply(reason: string): TemplateReply {
  const clean = String(reason ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_REASON)
    .replace(/[.\s]+$/, '');
  return reply([`That didn't go through: ${clean || 'unknown error'}. Nothing moved.`]);
}
