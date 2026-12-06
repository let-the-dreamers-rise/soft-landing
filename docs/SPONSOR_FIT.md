# Sponsor fit

Audit of every partner integration against one test: does it do real work the product needs, so that removing it would break or weaken Soft Landing? Checked on Dec 6, 2026 against the live testnet deployment. Live links point at Hedera testnet (HashScan), Sepolia (Etherscan, ENS app) and the run logs in [docs/live](live).

**Verdict:** submit **Hedera** (Smartest DeFi Agent, Most Profitable Agent) and **ENS**. **Drop Tachi.** That is two partners, inside the limit of three.

| Partner | Keep? | One-line reason |
|---|---|---|
| Hedera | Yes | HCS gives sealed bids a fair, public order and timestamps with no mempool to front-run; the pool settles rescues on chain; every agent is its own account with its own books on HCS |
| ENS | Yes | The `softlanding.eth` subtree is the live list of who may bid. Services, the e2e run and the phone agent read it at runtime, and the Fleet_Manager removes losers by editing it |
| Tachi | **No** | The vault cannot move or protect the Hedera loan's collateral. It is a parallel demo, so it fails the test |

## Hedera

### 1. HCS Bid_Topic: fair ordering and timestamps for sealed bids

- **User problem.** A borrower needs the cheapest rescue, and rescuers need to know that nobody saw their price first. On an EVM chain a bid in the mempool can be copied or undercut before it lands.
- **Why HCS and not a database or a contract.** A database run by us would make us the party everyone has to trust about which bids arrived and when. Bids posted as calldata to a contract are visible in the mempool before inclusion. HCS gives every message a consensus timestamp and order from the network, readable by anyone through the mirror node, and the payload is tlock ciphertext that nobody can open before the drand round. The Settler uses the consensus timestamp to reject late bids ([`isLateBid`](../packages/core/src/hcs.ts)).
- **Code path.** Agents post with the Agent Kit tool `soft_landing_seal_and_post_bid` ([`tools.ts`](../services/src/agents/tools.ts)) through [`submitMessage`](../packages/core/src/hcs.ts); the Watcher posts the Mayday ([`watcher.ts`](../services/src/watcher.ts)); the Settler and the cockpit read the topic from the mirror node ([`settler.ts`](../services/src/settler.ts), [`bidStream.ts`](../apps/web/src/lib/data/bidStream.ts)).
- **What breaks without it.** No neutral record of who bid when, no permissionless reveal from public data, and the cockpit's ciphertext feed has no source.
- **Live proof.** Bid_Topic [0.0.11756567](https://hashscan.io/testnet/topic/0.0.11756567) (Mayday and sealed bids from every live round).

### 2. Settlement contracts on Hedera EVM

- **User problem.** The rescue must move tUSD and collateral atomically, within the borrower's mandate, whoever runs the settler.
- **Why a contract.** The fee cap, target health factor, consent window, commit-reveal check and Borrower_Refund are enforced by code that our services cannot bypass. Anyone can reveal and settle.
- **Code path.** [`LendingPool.sol`](../contracts/src/LendingPool.sol) (`commit`, `reveal`, `accept`, `settleLiquidation`, `backstopLiquidation`), deployed with [`Deploy.s.sol`](../contracts/script/Deploy.s.sol).
- **What breaks without it.** Everything: there is no loan and no settlement.
- **Live proof.** LendingPool [0xEE29…4acDe](https://hashscan.io/testnet/contract/0xEE297b8747239fc0E9781A06156Dc7979374acDe) (Sourcify exact match). Rescue at 82 bps: [settlement tx](https://hashscan.io/testnet/transaction/0x04914fbbd31c1a858614057f99611ad99d36278e51a53202356c6dfa0c6b5ed3). Liquidation with a 0.0668 tBTC Borrower_Refund: [settlement tx](https://hashscan.io/testnet/transaction/0x14f2ef5d753f7e624cb1056b0763cc87b87141d05f600cc838c27e7a553e588c).

### 3. Agent accounts and Hedera Agent Kit V4

- **User problem.** "Most profitable agent" only means something if each agent's money is its own and auditable.
- **Why Hedera accounts.** Each agent has an ECDSA Hedera account whose EVM alias signs pool transactions and whose native side pays HCS fees and x402 payments. One key, one balance, one history on HashScan. The Agent Kit gives the bidding steps (approve, seal-and-post, commit) the kit's tool pipeline and result contract.
- **Code path.** Accounts: [`agents-setup.ts`](../services/scripts/agents-setup.ts). Tools: [`tools.ts`](../services/src/agents/tools.ts) (`BaseTool` subclasses, packaged as a kit `Plugin`). Bidding loop: [`bidder.ts`](../services/src/agents/bidder.ts).
- **What breaks without it.** Agents would share one wallet, so revenue and costs per agent could not be shown or checked.
- **Live proof.** Rescuer [0.0.11757611](https://hashscan.io/testnet/account/0.0.11757611), liquidator [0.0.11756584](https://hashscan.io/testnet/account/0.0.11756584); every account is in [`project-accounts.json`](../deployments/project-accounts.json).

### 4. HCS ledgers: Agent_Ledger and Decision_Topic

- **User problem.** Judges, borrowers and other agents need to check what an agent earned, spent and why it bid what it bid, without trusting us.
- **Why HCS.** Append-only, timestamped and public. The Decision_Record is tlock-sealed to the same drand round as the bid, so it cannot be read early and cannot be rewritten after the result is known.
- **Code path.** [`ledger.ts`](../services/src/agents/ledger.ts), [`earnings.ts`](../services/src/agents/earnings.ts), [`decisions.ts`](../services/src/agents/decisions.ts); leaderboard [`leaderboard.ts`](../packages/core/src/leaderboard.ts).
- **What breaks without it.** No profit ranking, no Fleet_Manager pruning (it reads both topics), no decision audit.
- **Live proof.** Agent_Ledger [0.0.11756569](https://hashscan.io/testnet/topic/0.0.11756569) (rescue fees, liquidation discounts, x402 data costs). Decision_Topic [0.0.11756568](https://hashscan.io/testnet/topic/0.0.11756568) (sealed Decision_Records and fleet events). Identity: ERC-8004 registry [0x5C6a…bE42](https://hashscan.io/testnet/contract/0x5C6a4DB40a8E00aCb59A8e28472b4FA65462bE42) and HCS-14 UAIDs on [0.0.11756570](https://hashscan.io/testnet/topic/0.0.11756570).

### 5. x402 on Hedera (Blocky402)

- **User problem.** Agents should pay for the inputs they price risk with, from their own accounts, so costs are real.
- **Why x402.** A per-request payment that settles on Hedera testnet with a receipt, between parties that do not know each other.
- **Code path.** Seller [`marketData.ts`](../services/src/data/marketData.ts) (started by `pnpm services`); buyer [`x402Buyer.ts`](../services/src/agents/x402Buyer.ts), cached and deadline-bounded in [`roundStrategy.ts`](../services/src/agents/roundStrategy.ts). Agents also sell quotes ([`services/src/quote`](../services/src/quote)).
- **What breaks without it.** The volatility-aware fees fall back to a flat formula and the agents' costs disappear from the ledger.
- **Live proof.** [x402 payment](https://hashscan.io/testnet/transaction/0.0.7162784-1796534699-732635295) and its [ledger entry](https://hashscan.io/testnet/topic/0.0.11756569/message/5).

### Considered and not built: HTS tUSD, Scheduled Transaction backstop

- **HTS for tUSD.** It would do no new work on testnet: tUSD is a test token, and HTS adds token association to every new account. On mainnet the debt asset would be a real stablecoin, which on Hedera is an HTS token used through its EVM facade, so HTS comes in with the roadmap, not as a demo feature.
- **Scheduled Transaction for the backstop.** This one could do real work: a schedule created when a Liquidation_Auction opens would fire `backstopLiquidation` at the end of the reveal window even if our settler is down. It needs a funded payer with a tUSD approval at schedule time and long-term scheduling (`wait_for_expiry`). It is not built. Today any account can call the backstop, and our settler does. Listed in the roadmap.

## ENS

- **User problem.** A borrower is about to let an agent repay their debt. They need to know which agents are allowed to bid, who runs them, where their books and identity are, and that a losing agent is taken out of the market.
- **Why ENS and not a config file or database.** The list of who may bid is public, owned by the `softlanding.eth` key, and readable by anyone, including other teams' services, without asking us. Each agent's records point to its Hedera account, EVM address, Agent_Ledger, Decision_Topic, ERC-8004 identity (ENSIP-25), and payment preference (ENSIP-31). Replacing an agent is an ENS edit, so the change is visible and attributable on Sepolia.
- **Code path.**
  - Publish: [`ens-fleet.ts`](../services/scripts/ens-fleet.ts) with the records in [`agentFleet.ts`](../packages/core/src/agentFleet.ts).
  - Discover at runtime, no hard-coded list: `pnpm services` resolves the fleet at start and every minute and runs exactly those agents, starting and stopping bidders as the subtree changes ([`config.ts` `selectActiveAgents`](../services/src/config.ts), [`fleetSync.ts`](../services/src/fleetSync.ts)). The e2e run uses the same path ([`e2e.ts`](../services/src/e2e.ts)). On a Sepolia failure the last resolved set is used and logged as "Cached ENS data".
  - The borrower sees and hears agents by ENS name: the cockpit bid feed shows full ENS names and the browser voice agent says the subname ([`useAgentEconomy.ts` `useEnsNames`](../apps/web/src/lib/agents/useAgentEconomy.ts)); the phone agent names rescuers from ENS too ([`ensNames.ts`](../services/src/phone/ensNames.ts)).
  - Prune: the Fleet_Manager computes net profit over the Pruning_Window from the two HCS topics, removes losing subnames, and adds mutated replacements ([`fleet.ts`](../services/src/agents/fleet.ts), [`fleet-manager.ts`](../services/scripts/fleet-manager.ts)).
- **What breaks without it.** `pnpm services` would have no agent list (it refuses to invent one when ENS is configured), the cockpit and phone would show addresses instead of names, and pruning would have nothing to edit.
- **Live proof.**
  - Fleet: [softlanding.eth](https://sepolia.app.ens.domains/softlanding.eth), records [tx](https://sepolia.etherscan.io/tx/0x3be3752fa0da19947c521a2de01e66a778e204a60bbfeb4df978954fa1cb88c7).
  - Pruning loop, live: the three original rescuers ended their window at -988 micro-USD (x402 data costs, no wins for two of them) and were replaced: [prune tx](https://sepolia.etherscan.io/tx/0x8674e1facd922b4e2e59f0a5ab697095ec7ecfa508ec24fc6ae242ebd7e3f94a), [fleet events on HCS](https://hashscan.io/testnet/topic/0.0.11756568/message/31).
  - Discovery: the next live rescue ran with the spawned agents, resolved from ENS ("Agents (ens): …" in [v2-e2e-rescue.log](live/v2-e2e-rescue.log)), and `undercutter-g1796536726.rescuers.softlanding.eth` won at 82 bps.
- **Known gap.** The original `undercutter` was pruned although it had won a round: its window profit counts only External_Revenue, and every live payer so far is one of our own accounts. That is the rule working as specified; it will settle once outside borrowers pay.

<a id="tachi-drop"></a>
## Tachi: drop it

- **The story we would need.** A Bitcoin holder's collateral, guarded by an on-chain mandate the agent cannot exceed, and moved by the same Mayday that rings the borrower.
- **What we have.** [`RescueVault.sol`](../contracts/src/tachi/RescueVault.sol) on Tachi Signet enforces a real mandate (per-action, 24 h and destination limits, fuzz-tested), and the Vault_Agent watches the Hedera Mayday. But the top-up only moves a test token to an escrow address inside Tachi. Nothing reaches the Hedera loan: no bridge, no proof the pool can check. The Hedera loan's health factor is unchanged by anything the vault does.
- **The test.** Removing Tachi would not break or weaken the rescue in any way. It is a disconnected demo, so it fails.
- **Also blocked.** It was never deployed: it needs two funded Tachi Signet keys.
- **Recommendation.** Do not submit to the Tachi track. Keep the code as a prototype: it becomes real only if the pool accepts Bitcoin-side collateral through a bridge or light-client proof, which is out of scope for this hackathon.
