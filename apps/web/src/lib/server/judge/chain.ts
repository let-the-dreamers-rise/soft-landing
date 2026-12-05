/**
 * Live {@link JudgeChain} on Hedera testnet (chain id 296) through the Hashio JSON-RPC relay.
 * Server-only: uses JUDGE_PRIVATE_KEY (falls back to EVM_PRIVATE_KEY), the deployer that owns the
 * SimulatedFeed and the test tokens. Never runs against another chain: the chain id is checked
 * before the first write.
 */
import { createPublicClient, createWalletClient, decodeEventLog, http, isAddress, maxUint256, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { HEDERA_TESTNET_CHAIN_ID, HEDERA_TESTNET_RPC_URL, hederaTestnet } from '@/lib/chain';
import type { JudgeChain, JudgeLoanState, TxRef } from './handler';

const poolAbi = parseAbi([
  'struct Mandate { uint16 maxRescueFeeBps; uint256 targetHF; bool autoAccept; uint256 autoAcceptHF; address delegate; uint256 perCommandTopUp; }',
  'struct Loan { address borrower; uint256 collateral; uint256 debt; Mandate mandate; uint256 reserve; uint256 openRoundId; }',
  'function openLoan(uint256 collateralAmt, uint256 borrowAmt, Mandate m) returns (uint256 loanId)',
  'function depositReserve(uint256 loanId, uint256 amt)',
  'function getLoan(uint256 loanId) view returns (Loan)',
  'function collateralAsset() view returns (address)',
  'event LoanOpened(uint256 indexed loanId, address indexed borrower, uint256 collateral, uint256 debt, uint256 healthFactor)',
]);
const tokenAbi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
  'function mint(address, uint256)',
]);
const feedAbi = parseAbi([
  'function latestPrice() view returns (uint256)',
  'function crashActive() view returns (bool)',
  'function setPrice(uint256 priceWad)',
  'function startCrash(uint256 startPriceWad, uint256 targetPriceWad, uint64 duration)',
]);

export interface LiveJudgeEnv {
  privateKey: `0x${string}`;
  pool: `0x${string}`;
  feed: `0x${string}`;
  rpcUrl: string;
}

/** Reads the judge config from server env. Null (Judge_Mode off) if anything is missing. */
export function judgeEnv(env: NodeJS.ProcessEnv = process.env): LiveJudgeEnv | null {
  const key = (env.JUDGE_PRIVATE_KEY || env.EVM_PRIVATE_KEY || '').trim();
  const pool = (env.NEXT_PUBLIC_POOL_ADDRESS || '').trim();
  const feed = (env.NEXT_PUBLIC_FEED_ADDRESS || '').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(key) || !isAddress(pool) || !isAddress(feed)) return null;
  return { privateKey: key as `0x${string}`, pool, feed, rpcUrl: env.HEDERA_RPC_URL?.trim() || HEDERA_TESTNET_RPC_URL };
}

export function createLiveJudgeChain(cfg: LiveJudgeEnv): JudgeChain {
  const account = privateKeyToAccount(cfg.privateKey);
  const transport = http(cfg.rpcUrl);
  const pub = createPublicClient({ chain: hederaTestnet, transport });
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport });
  let checked = false;
  let collateral: `0x${string}` | null = null;

  async function assertTestnet() {
    if (checked) return;
    const id = await pub.getChainId();
    if (id !== HEDERA_TESTNET_CHAIN_ID) throw new Error(`Refusing to write: RPC chain id ${id} is not Hedera testnet (296)`);
    checked = true;
  }

  async function send(label: string, request: Parameters<typeof wallet.writeContract>[0]): Promise<TxRef> {
    await assertTestnet();
    const hash = await wallet.writeContract(request);
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`${label} reverted (${hash})`);
    return { label, hash };
  }

  return {
    projectAddress: account.address,
    latestPrice: () => pub.readContract({ address: cfg.feed, abi: feedAbi, functionName: 'latestPrice' }),
    crashActive: () => pub.readContract({ address: cfg.feed, abi: feedAbi, functionName: 'crashActive' }),
    async getLoan(loanId): Promise<JudgeLoanState> {
      const l = await pub.readContract({ address: cfg.pool, abi: poolAbi, functionName: 'getLoan', args: [loanId] });
      return { borrower: l.borrower, collateral: l.collateral, debt: l.debt, openRoundId: l.openRoundId, delegate: l.mandate.delegate };
    },
    async openLoan(terms) {
      const txs: TxRef[] = [];
      collateral ??= await pub.readContract({ address: cfg.pool, abi: poolAbi, functionName: 'collateralAsset' });
      const need = terms.collateral + terms.reserve;
      const balance = await pub.readContract({ address: collateral, abi: tokenAbi, functionName: 'balanceOf', args: [account.address] });
      if (balance < need) {
        // The project account owns the test token; minting test tBTC costs nothing but gas.
        txs.push(await send('Mint test tBTC', { address: collateral, abi: tokenAbi, functionName: 'mint', args: [account.address, need * 10n], account, chain: hederaTestnet }));
      }
      const allowance = await pub.readContract({ address: collateral, abi: tokenAbi, functionName: 'allowance', args: [account.address, cfg.pool] });
      if (allowance < need) {
        txs.push(await send('Approve pool', { address: collateral, abi: tokenAbi, functionName: 'approve', args: [cfg.pool, maxUint256], account, chain: hederaTestnet }));
      }
      await assertTestnet();
      const hash = await wallet.writeContract({
        address: cfg.pool,
        abi: poolAbi,
        functionName: 'openLoan',
        args: [terms.collateral, terms.borrow, terms.mandate],
        account,
        chain: hederaTestnet,
      });
      const receipt = await pub.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error(`openLoan reverted (${hash})`);
      let loanId: bigint | null = null;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== cfg.pool.toLowerCase()) continue;
        try {
          const ev = decodeEventLog({ abi: poolAbi, data: log.data, topics: log.topics, strict: false });
          if (ev.eventName === 'LoanOpened' && ev.args.loanId !== undefined) loanId = ev.args.loanId;
        } catch {
          // other event
        }
      }
      if (loanId === null) throw new Error(`openLoan receipt has no LoanOpened event (${hash})`);
      txs.push({ label: 'Open loan', hash });
      txs.push(await send('Deposit Top_Up_Reserve', { address: cfg.pool, abi: poolAbi, functionName: 'depositReserve', args: [loanId, terms.reserve], account, chain: hederaTestnet }));
      return { loanId, txs };
    },
    async fundDelegate(address, tinybar) {
      await assertTestnet();
      // The relay takes value in weibars (18 decimals): 1 tinybar = 1e10 weibar.
      const hash = await wallet.sendTransaction({ to: address, value: tinybar * 10n ** 10n, account, chain: hederaTestnet });
      const receipt = await pub.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error(`delegate funding reverted (${hash})`);
      return { label: 'Fund session delegate (testnet HBAR)', hash };
    },
    setPrice: (priceWad) =>
      send('Reset simulated price', { address: cfg.feed, abi: feedAbi, functionName: 'setPrice', args: [priceWad], account, chain: hederaTestnet }),
    startCrash: (from, to, durationS) =>
      send('Start crash simulation', {
        address: cfg.feed,
        abi: feedAbi,
        functionName: 'startCrash',
        args: [from, to, BigInt(durationS)],
        account,
        chain: hederaTestnet,
      }),
  };
}
