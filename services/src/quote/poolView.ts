import { createPublicClient, http, parseAbi, BaseError, ContractFunctionRevertedError } from 'viem';
import type { Address, PublicClient } from 'viem';
import type { PoolView } from './types.js';

/** The read-only slice of the Lending_Pool ABI the quote API uses. */
export const poolReadAbi = parseAbi([
  'function getLoan(uint256 loanId) view returns ((address borrower, uint256 collateral, uint256 debt, (uint16 maxRescueFeeBps, uint256 targetHF, bool autoAccept, uint256 autoAcceptHF, address delegate, uint256 perCommandTopUp) mandate, uint256 reserve, uint256 openRoundId))',
  'function roundPhase(uint256 roundId) view returns (uint8)',
  'function healthFactor(uint256 loanId) view returns (uint256)',
  'function repayQuote(uint256 loanId, uint256 feeBps) view returns (uint256)',
  'error LoanNotFound(uint256 loanId)',
]);

/** RoundPhase values (contracts/src/LendingPool.sol). */
const PHASE_BIDDING = 1;
const PHASE_REVEALING = 2;
const PHASE_CONSENT = 3;
const PHASE_SETTLING = 5;

/** Phases in which a round is still live. None (0) and Closed (4) are not. */
export function isLivePhase(phase: number): boolean {
  return phase === PHASE_BIDDING || phase === PHASE_REVEALING || phase === PHASE_CONSENT || phase === PHASE_SETTLING;
}

/** Reads the Lending_Pool on Hedera testnet through the JSON-RPC relay. */
export function createViemPoolView(opts: { rpcUrl: string; pool: Address; client?: PublicClient }): PoolView {
  const client: PublicClient = opts.client ?? createPublicClient({ transport: http(opts.rpcUrl) });
  const address = opts.pool;

  async function loan(loanId: bigint) {
    try {
      return await client.readContract({ address, abi: poolReadAbi, functionName: 'getLoan', args: [loanId] });
    } catch (err) {
      if (err instanceof BaseError) {
        const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
        if (reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName === 'LoanNotFound') return null;
      }
      throw err;
    }
  }

  return {
    async loanExists(loanId) {
      return (await loan(loanId)) !== null;
    },
    async hasOpenRound(loanId) {
      const l = await loan(loanId);
      if (!l || l.openRoundId === 0n) return false;
      const phase = await client.readContract({ address, abi: poolReadAbi, functionName: 'roundPhase', args: [l.openRoundId] });
      return isLivePhase(Number(phase));
    },
    healthFactor: (loanId) => client.readContract({ address, abi: poolReadAbi, functionName: 'healthFactor', args: [loanId] }),
    repayQuote: (loanId, feeBps) =>
      client.readContract({ address, abi: poolReadAbi, functionName: 'repayQuote', args: [loanId, BigInt(feeBps)] }),
  };
}
