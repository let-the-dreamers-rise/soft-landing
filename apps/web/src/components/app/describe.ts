import { CLOSE_REASONS } from '@/lib/app/config';
import { fmt, fmtHf, type PoolEvent } from '@/lib/app/data';
import { agentName } from './agentNames';

/** One plain sentence and an icon for a pool event. */
export function describe(e: PoolEvent): { icon: string; text: string } {
  const a = e.args;
  const loan = a.loanId !== undefined ? `loan #${String(a.loanId)}` : `round #${String(a.roundId)}`;
  switch (e.name) {
    case 'LoanOpened':
      return { icon: '＋', text: `Loan #${String(a.loanId)} opened: ${fmt(a.debt as bigint, 0)} tUSD against ${fmt(a.collateral as bigint, 4)} tBTC (health ${fmtHf(a.healthFactor as bigint)})` };
    case 'Repaid':
      return { icon: '↩', text: `${fmt(a.amount as bigint, 2)} tUSD repaid on ${loan}` };
    case 'Withdrawn':
      return { icon: '↑', text: `${fmt(a.amount as bigint, 4)} tBTC withdrawn from ${loan}` };
    case 'MandateUpdated':
      return { icon: '⚙', text: `Protection set on ${loan}` };
    case 'ReserveDeposited':
      return { icon: '◆', text: `${fmt(a.amount as bigint, 4)} tBTC added to ${loan}'s reserve` };
    case 'ReserveWithdrawn':
      return { icon: '◇', text: `${fmt(a.amount as bigint, 4)} tBTC taken back from ${loan}'s reserve` };
    case 'ToppedUp':
      return { icon: '⇡', text: `${fmt(a.amount as bigint, 4)} tBTC moved from reserve into ${loan}` };
    case 'RoundOpened':
      return { icon: '◉', text: `Rescue round #${String(a.roundId)} opened for ${loan} (fee cap ${(Number(a.maxFeeBps) / 100).toFixed(2)}%)` };
    case 'BidCommitted':
      return { icon: '▓', text: `${agentName(a.bidder as string)} posted a sealed bid in round #${String(a.roundId)}` };
    case 'BidRevealed':
      return { icon: '◐', text: `${agentName(a.bidder as string)} revealed ${(Number(a.feeBps) / 100).toFixed(2)}% in round #${String(a.roundId)}` };
    case 'WinnerSelected':
      return { icon: '★', text: `${agentName(a.bidder as string)} won round #${String(a.roundId)} at ${(Number(a.feeBps) / 100).toFixed(2)}%` };
    case 'RescueSettled':
      return { icon: '✓', text: `${loan} rescued by ${agentName(a.winner as string)} at ${(Number(a.feeBps) / 100).toFixed(2)}%: ${fmt(a.repay as bigint, 0)} tUSD repaid` };
    case 'RoundClosed':
      return { icon: '■', text: `Round #${String(a.roundId)} closed: ${CLOSE_REASONS[Number(a.reason)] ?? 'ended'}` };
    case 'LiquidationOpened':
      return { icon: '⚠', text: `Liquidation auction opened for ${loan}` };
    case 'LiquidationSettled':
      return { icon: '⚠', text: `${loan} liquidated by ${agentName(a.winner as string)}; ${fmt(a.borrowerRefund as bigint, 4)} tBTC refunded to the borrower` };
    default:
      return { icon: '•', text: `${e.name} on ${loan}` };
  }
}
