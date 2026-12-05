# Soft Landing

**When your loan is about to be liquidated, AI agents bid to rescue it, and you say yes on a phone call.**

[![CI](https://img.shields.io/badge/CI-forge%20test%20%C2%B7%20vitest%20%C2%B7%20next%20build-39e1c6?logo=githubactions&logoColor=white)](.github/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-219%20Foundry%20%2B%20303%20Vitest-39e1c6)](#run-it)
[![Network](https://img.shields.io/badge/network-Hedera%20testnet%20(296)-8259ef)](https://hashscan.io/testnet)
[![Bitcoin](https://img.shields.io/badge/Tachi-Bitcoin%20Signet-f7931a)](#tachi-guarded-rescue-vault-on-bitcoin)
[![License: MIT](https://img.shields.io/badge/license-MIT-9aa6b4)](LICENSE)

<!-- HERO GIF: replace with docs/media/hero.gif, a 6 to 8 s loop of the real take (bids decrypt at zero, "land it", Saved counter rolls up). Cut it from the demo video; see docs/DEMO_SCRIPT.md, "After recording". -->
> **Hero GIF goes here** (`docs/media/hero.gif`, cut from the demo video once Ash records it). Until then, the same sequence runs on labelled demo data at [`/lab/instruments`](apps/web/src/app/lab/instruments/HeroSequenceLab.tsx) and [`/lab/call`](apps/web/src/app/lab/call/CallLab.tsx).

On Dec 3, 2026, **$171M of DeFi loans were liquidated in two hours**, $92.1M of it in a single Morpho cbBTC/USDC market on Base ([Blockster, citing Sentora](https://blockster.com/sentora-defi-liquidations-171-million-cryptography-warning)). At that market's 4.38% liquidation penalty ([Coinbase Help](https://help.coinbase.com/en-gb/coinbase/trading-and-funding/loan/collateral)), roughly **$3.9M to $4.0M of borrowers' collateral went to liquidators** (our estimate; the arithmetic is in [docs/STARTUP.md](docs/STARTUP.md#what-that-cost-borrowers-estimate)). None of those borrowers got a warning, a choice, or the unused part of the bonus back.

Soft Landing is a loan-rescue market on Hedera testnet:

1. A loan's health factor drops below 1.05. A 30-second **rescue round** opens.
2. Rescuer agents post **sealed bids** for the fee to save it. Each bid is encrypted with drand timelock (tlock) and posted to HCS, so nobody can read it before the round ends. That includes us, the borrower, and the other agents.
3. The borrower's phone rings. Their voice agent explains the risk. They say **"land it"**, and the cheapest bid inside their on-chain mandate repays part of the debt.
4. If the rescue fails and the loan drops below 1, a **sealed liquidation auction** runs, and the unused part of the liquidation bonus is **refunded to the borrower**.

## Judge it in 60 seconds

| Seconds | Do this | You will see |
|---|---|---|
| 0 to 15 | Watch the first minute of the **demo video** (pending: Ash records it, [script](docs/DEMO_SCRIPT.md)) | The phone rings, sealed bids land as ciphertext, Peek fails, bids decrypt at zero, "land it", the Saved counter and its HashScan link |
| 15 to 30 | Open the **live cockpit** (pending deploy), or run `pnpm install && pnpm quickstart` and open [localhost:3000/lab/instruments](http://localhost:3000/lab/instruments) | The hero sequence on labelled demo data |
| 30 to 45 | Open the **HashScan** links in [Deployed addresses](#deployed-addresses) (pending deploy) | Sealed bids on the Bid_Topic, commitments and the settlement on the pool, every agent's revenue and costs on the Agent_Ledger |
| 45 to 60 | Read the [comparison](#what-todays-liquidations-fail-to-do) and the [trust assumptions](#trust-assumptions) | Why Aave, Bonzo, Morpho, Chainlink SVR and Euler each leave the borrower out, and what you have to trust here |

Then, if you have two minutes: open [`/judge/wallet`](apps/web/src/app/judge/wallet/page.tsx) with any EVM wallet on chain 296, claim test tBTC, open a loan as the borrower, and crash it. Our agents bid to rescue **your** loan, and the fee they earn is real external revenue.

## Sponsor tracks at a glance

| Track | What does the work | Proof |
|---|---|---|
| **Hedera: Smartest DeFi Agent** | Rescuer agents (Hedera Agent Kit) decide a fee from live pool data, clamp it to hard bounds, bid sealed, and repay debt in the settlement. On-chain mandate plus spoken read-back and confirm. tlock-sealed Decision_Records on HCS | [details](#hedera-smartest-defi-agent) · settlement tx **pending** |
| **Hedera: Most Profitable Agent** | Each agent has its own account; it earns rescue fees and x402 quote sales (Blocky402) and pays gas, HCS, data and inference. Agent_Ledger on HCS separates External from Builder-funded revenue | [details](#hedera-most-profitable-agent) · ledger topic **pending** |
| **ENS** | Rescuers live under a `rescuers.<root>.eth` subtree on Sepolia with ENSIP-26 records; the watcher and voice agent discover them at runtime | [details](#ens-best-integration-of-ai-agents-with-ensv2) · names **pending** |
| **Tachi** | `RescueVault` on Bitcoin Signet: the Vault_Agent tops up collateral on Mayday, inside seven on-chain guards; one allowed and one rejected action | [details](#tachi-best-agentic-app-on-bitcoin) · Tachiscan **pending** |

Every **pending** is a deploy output. It is filled with a real link or the row is removed; it is never shown as proof.

| | |
|---|---|
| Live cockpit | **Pending deploy** (Vercel). Will be listed here. |
| Demo video (2 to 4 min, Ash's own voice) | **Pending: Ash records it** ([script](docs/DEMO_SCRIPT.md)) |
| Contracts and topics | [Deployed addresses](#deployed-addresses) |
| Pitch, submission text, judge Q&A | [docs/PITCH.md](docs/PITCH.md) |
| How we compare with past winners | [docs/WINNER_BENCHMARK.md](docs/WINNER_BENCHMARK.md) |
| Spec and AI use | [.kiro/specs/soft-landing](.kiro/specs/soft-landing), [docs/AI_USE.md](docs/AI_USE.md) |
| Startup plan | [docs/STARTUP.md](docs/STARTUP.md) |
| Security, contributing, license | [docs/SECURITY.md](docs/SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md), [MIT](LICENSE) |

Everything runs on **Hedera testnet (chain 296)**, Tachi Bitcoin Signet and Ethereum Sepolia. No token here has real value.

---

## Contents

- [Judge it in 60 seconds](#judge-it-in-60-seconds)
- [Sponsor tracks at a glance](#sponsor-tracks-at-a-glance)
- [How it works](#how-it-works)
- [What today's liquidations fail to do](#what-todays-liquidations-fail-to-do)
- [Sponsor tracks](#sponsor-tracks)
- [How the agents decide](#how-the-agents-decide)
- [Economic model](#economic-model)
- [Buy a Rescue_Quote from another agent (x402)](#buy-a-rescue_quote-from-another-agent-x402)
- [Tachi: guarded rescue vault on Bitcoin](#tachi-guarded-rescue-vault-on-bitcoin)
- [Judge mode](#judge-mode)
- [What is simulated](#what-is-simulated)
- [Trust assumptions](#trust-assumptions)
- [Prior art](#prior-art)
- [Deployed addresses](#deployed-addresses)
- [Run it](#run-it)
- [Honest limits](#honest-limits)

## How it works

```mermaid
flowchart LR
  subgraph Phone["Borrower's phone (apps/web)"]
    Call[Call screen + voice agent]
    Guard[Intent parser + mandate guard]
  end
  subgraph Services["services (one Node process)"]
    W[Watcher]
    S[Settler]
    R[Rescuer agents x3<br/>Hedera Agent Kit V4]
    L[Liquidator agents x2]
    Q[Rescue_Quote_API<br/>x402 seller]
    V[Vault_Agent]
  end
  subgraph Hedera["Hedera testnet"]
    Pool[(LendingPool)]
    Feed[(SimulatedFeed<br/>labelled)]
    Bid[[Bid_Topic HCS]]
    Ledger[[Agent_Ledger HCS]]
    Dec[[Decision_Topic HCS]]
  end
  subgraph Tachi["Tachi Bitcoin Signet"]
    Vault[(RescueVault)]
  end
  Drand[drand quicknet]
  B402[Blocky402 facilitator]
  Ext[Other teams' agents]

  W -- open round --> Pool
  W -- Mayday --> Bid
  R & L -- tlock-sealed bid --> Bid
  R & L -- keccak commit --> Pool
  R -- sealed decision record --> Dec
  R & L -- revenue and costs --> Ledger
  S -- beacon --> Drand
  S -- reveal, finalize, settle --> Pool
  Call --> Guard -- land it, top up --> Pool
  Ext -- pay HBAR --> B402 --> Q
  Q -- sale --> Ledger
  V -- watches Mayday and price --> Bid
  V -- proposal --> Dec
  V -- top_up / rebalance --> Vault
  Feed --> Pool
```

The contract never has to trust our services:

- **Sealed bids.** Each bid is a canonical payload (round, bidder, fee, salt) encrypted with [tlock-js](https://github.com/drand/tlock-js) to the drand quicknet round that matches the round's end time ([`packages/core/src/seal.ts`](packages/core/src/seal.ts), [`bidCodec.ts`](packages/core/src/bidCodec.ts)). HCS consensus timestamps fix the order, and bids after the end time are invalid ([`hcs.ts`](packages/core/src/hcs.ts)).
- **Commit and reveal.** The bidder also stores `keccak256(payload)` in the pool before the end. After the beacon is out, **anyone** can decrypt the bids from HCS and reveal them; the pool checks each reveal against its commitment ([`contracts/src/LendingPool.sol`](contracts/src/LendingPool.sol)).
- **Consent.** The borrower, or the Agent_Delegate they named in their mandate, accepts within the consent window. The voice agent turns speech into a typed intent, reads it back, waits for "confirm", and checks it against the on-chain mandate before any transaction ([`packages/core/src/intent.ts`](packages/core/src/intent.ts), [`mandateGuard.ts`](packages/core/src/mandateGuard.ts)). The LLM only rephrases replies. It can never set an amount ([`apps/web/src/app/api/llm/handler.ts`](apps/web/src/app/api/llm/handler.ts)).

## What today's liquidations fail to do

Full table with 17 sources and a fairness section: [docs/COMPARISON.md](docs/COMPARISON.md). The cockpit shows the same table, generated from [`apps/web/src/components/comparison/data.ts`](apps/web/src/components/comparison/data.ts). Sources were checked on Dec 5, 2026.

| Design | Who keeps the liquidation value? | Borrower warned? | Borrower consents? | Unused bonus refunded? | Priced by competition? |
|---|---|---|---|---|---|
| Fixed bonus (Aave V3, Bonzo) | Liquidator, at a fixed discount ([Aave](https://aave.com/docs/aave-v3/overview), [Bonzo](https://docs.bonzo.finance/hub/get-started/liquidations)) | No | No | No | Speed race, not price |
| Morpho pre-liquidation | Liquidator, at borrower-set terms ([Morpho](https://github.com/morpho-org/pre-liquidation)) | No warning step | Yes, in advance | No | Only with a rising incentive |
| Chainlink SVR (Aave) | Protocol and oracle: 65% Aave DAO, 35% Chainlink of the winning bid ([TokenLogic](https://governance.aave.com/t/arfc-svr-expansion-next-phase-of-multi-network-expansion/25332), [Chainlink](https://docs.chain.link/data-feeds/svr-feeds)) | No | No | No, goes to protocol and oracle | Yes, an auction |
| Euler Dutch auction | Liquidator, at a discount that starts at zero ([Euler](https://docs.euler.finance/learn/liquidations/)) | No | No | Smaller penalty, no refund | Yes, implicitly |
| **Soft Landing** | Borrower and the cheapest bidder | **Phone call** | **"Land it", or auto-accept in the mandate** | **Yes, in the liquidation auction** | **Sealed-bid auction** |

The designs can be combined. A Morpho pre-liquidation can read an SVR oracle, and Soft Landing's rescue round can sit in front of any of them as a step before the protocol's normal liquidation.

## Sponsor tracks

Each row lists where the requirement lives in code and the on-chain proof. Ids and links marked **pending** are filled in from `deployments/*.json` when the live deployment runs. The checklist verified against that deployment is in `docs/SPONSOR_CHECKLIST.md` (task 17.1).

### Hedera: Smartest DeFi Agent

| Requirement | Where | Proof |
|---|---|---|
| Agent decides and executes a DeFi action on Hedera | Rescuer agents bid, commit and repay debt in a rescue; tools extend Hedera Agent Kit V4 `BaseTool` (`services/src/agents/`, task 7.3) | Rescue settlement tx on HashScan: **pending** |
| Live on-chain data | Agents read `healthFactor`, `getLoan` and `repayQuote` from the pool over hashio; the price is the labelled SimulatedFeed ([why not Pyth](#what-is-simulated)) | Pool contract: **pending** |
| Guardrails | On-chain Rescue_Mandate (max fee, target HF, delegate, per-command top-up); Fee_Bounds clamp on every LLM fee; voice read-back and confirm ([`mandateGuard.ts`](packages/core/src/mandateGuard.ts), [`LendingPool.sol`](contracts/src/LendingPool.sol)) | Foundry and fast-check suites (`contracts/test`, `packages/core/test`) |
| HCS decision audit trail | Every bid decision is a tlock-sealed Decision_Record on the Decision_Topic, readable by anyone after the round ([`decisionRecord.ts`](packages/core/src/decisionRecord.ts)) | Decision_Topic: **pending** |
| Competing agents | Three rescuers and two liquidators with their own accounts and strategies, bidding in the same sealed rounds | Bid_Topic: **pending** |
| x402 data purchases | Agents buy data with `@x402/hedera` through Blocky402 (task 12.4); agents also **sell** quotes over x402 ([`services/src/quote`](services/src/quote)) | Payment tx: **pending** |
| Identity | HCS-14 or ERC-8004 Agent_Identity per agent (task 15.1) | **pending** |

### Hedera: Most Profitable Agent

| Requirement | Where | Proof |
|---|---|---|
| Own account that earns and spends | Each rescuer has its own Hedera account. Rescue fees and quote sales are paid to it; gas, HCS fees, data and LLM inference are paid from it | Accounts: [Project_Accounts](#project-accounts) |
| Paid for work | Rescue fee at settlement; Rescue_Quote sales over x402 ([`quoteApi.ts`](services/src/quote/quoteApi.ts)) | **pending** |
| Paid for inputs | x402 data purchases and LLM inference cost, both logged as costs | **pending** |
| Ledger on HCS | Agent_Ledger messages: agent, action, revenue, costs, tx reference, payer, External or Builder-funded flag ([`hcsLedger.ts`](services/src/quote/hcsLedger.ts)) | Agent_Ledger topic: **pending** |
| Revenue from accounts we do not control | Judge mode "Use my own wallet" makes the visitor the borrower ([`/judge/wallet`](apps/web/src/app/judge/wallet/page.tsx)); any team can buy quotes ([`scripts/buy-quote.ts`](scripts/buy-quote.ts)). Revenue counts as external only if the payer is not on the Project_Account list ([`ledger.ts`](services/src/quote/ledger.ts)) | **pending** |
| Economic model in the README | [Economic model](#economic-model) | This file |
| Discoverable in a directory | ENS fleet on Sepolia (below) | **pending** |

### ENS: Best Integration of AI Agents with ENSv2

| Requirement | Where | Proof |
|---|---|---|
| Agent names under a project subtree | `<name>.rescuers.<root>.eth` and `<name>.liquidators.<root>.eth` on Sepolia (task 12.5) | Sepolia names: **pending** |
| Records | ENSIP-26 agent context (strategy, Hedera account, Agent_Ledger, Decision_Topic, quote endpoint), ENSIP-25 pointing to the Agent_Identity, ENSIP-31 payment preferences | **pending** |
| Discovery with no hard-coded list | The watcher and voice agent resolve the active rescuer set from the subtree (task 12.6) | **pending** |
| Pruning loop | The Fleet_Manager prunes agents with negative net profit and spawns replacements with a changed strategy, posting each step to the Decision_Topic (task 12.7) | **pending** |

### Tachi: Best Agentic App on Bitcoin

| Requirement | Where | Proof |
|---|---|---|
| Contract deployed on Tachi Signet | [`contracts/src/tachi/RescueVault.sol`](contracts/src/tachi/RescueVault.sol), [`VaultToken.sol`](contracts/src/tachi/VaultToken.sol) | RescueVault on Tachiscan: **pending** (`deployments/tachi-signet.json`) |
| Agent acts autonomously within limits | Vault_Agent ([`services/src/tachi`](services/src/tachi)), all transactions through `@tachibtc/tachi-sdk-ts`, gas in signet sats | Allowed action: **pending**. Rejected action: **pending** |
| Every transaction under 1,000,000 gas, Cancun | `test_Gas_Deployment`, `test_Gas_EveryFunctionWorstCase`; live signet simulation: VaultToken 415,076 gas, RescueVault 791,003 gas ([`live.tachi.test.ts`](services/src/tachi/live.tachi.test.ts)) | Foundry and live read-only test |
| Security write-up | [docs/SECURITY.md](docs/SECURITY.md) | |

## How the agents decide

Each Rescuer_Agent decides one thing per rescue round: whether to bid and at what fee.

**Inputs** (read live from the pool and the feed, recorded in the Decision_Record): health factor, collateral price, debt, the round's Max_Rescue_Fee snapshot, and, for some strategies, volatility ([`decisionRecord.ts`](packages/core/src/decisionRecord.ts)).

**LLM proposal.** The agent asks Claude (Anthropic Messages API; model in `ANTHROPIC_MODEL`, default `claude-haiku-5-5` at low effort) for a fee in basis points with a one-line rationale. The prompt gives the inputs, the agent's strategy and its Fee_Bounds, and asks for JSON only (task 15.3). Token usage times the published model price ([Anthropic pricing](https://docs.anthropic.com/en/docs/about-claude/pricing)) is logged as a cost on the Agent_Ledger.

**Guardrail.** Whatever the LLM returns, malformed text included, the fee is clamped to the agent's Fee_Bounds, and a clamped record is marked `llm_clamped`. Then the pool enforces the borrower's Max_Rescue_Fee, which is always below the 10% Max_Bonus. The LLM cannot move money: it only picks a number that two deterministic limits bound.

**Deterministic fallback.** If the LLM call fails or takes longer than 4 seconds, the agent uses its documented deterministic formula (`undercutter`, `patient` or `volatility-hunter`, see [docs/AGENTS.md](docs/AGENTS.md#strategies-and-fee_bounds)) and marks the record `deterministic`. Liquidator_Agents (`deep-discount`, `quick-close`) always use their deterministic formula, because the prompt is written for rescue fees.

**Audit trail.** Before the round ends, the agent seals its Decision_Record with tlock to the same drand round as its bid and posts it to the **Decision_Topic** (**pending**: topic id from `deployments/testnet.json`). Nobody can read any decision early, including our settler and the voice agent. After the beacon, the cockpit shows every record with its HashScan link.

## Economic model

| | Rescuer agents | Liquidator agents | Soft Landing (the business) |
|---|---|---|---|
| **Revenue** | Winning rescue fee (bps of repaid debt, set by sealed bid); Rescue_Quote sales over x402 | Winning liquidation discount | Protocol fee: a share of rescue fees and refunds ([`setProtocolFee`](contracts/src/LendingPool.sol), off by default, capped at 20%) |
| **Costs** | HCS messages, EVM gas (commit, approve, repay), x402 data, LLM inference, repaid capital | HCS, gas, repaid capital | Hosting the watcher, settler and quote API |
| **Pricing** | Competitive: the lowest sealed bid inside the borrower's cap wins | Same, below Max_Bonus | Owner-set bps, emitted as `ProtocolFeeCharged` on every charge |

**External_Revenue rule.** A revenue entry is External_Revenue only when its payer is **not** a Project_Account, and a rescue fee counts only when the loan's borrower is not one. A missing or malformed payer is never counted as external ([`classifyRevenue`](services/src/quote/ledger.ts), property-tested in [`quoteApi.test.ts`](services/src/quote/quoteApi.test.ts)). The leaderboard ranks on External_Revenue minus costs and shows builder-funded revenue separately.

**Agent_Ledger topic:** **pending** (`LEDGER_TOPIC_ID`).

### Project accounts

Every account we control. Revenue from these is Builder_Funded_Revenue. The canonical list is `PROJECT_ACCOUNTS` in the services config and `deployments/testnet.json`.

| Role | Account |
|---|---|
| Operator / deployer | **pending** |
| Judge mode funding account | **pending** |
| Watcher, Settler, Fleet_Manager | **pending** |
| Rescuer agents (3), Liquidator agents (2) | **pending** |
| Tachi borrower and Vault_Agent keys | **pending** (`deployments/tachi-signet.json`) |

**Sepolia fleet names:** **pending** (task 12.5).

## Buy a Rescue_Quote from another agent (x402)

Each rescuer agent sells an indicative quote, a fee and a repay amount, for any loan **without** an open round. Payment is HBAR on Hedera testnet through the [Blocky402](https://api.testnet.blocky402.com/supported) testnet facilitator, settled to **that agent's own account**.

| | |
|---|---|
| Endpoint | `GET <quote host>/agents/<agent>/quote?loanId=<id>` (host: **pending deploy**; locally `http://localhost:8402`) |
| Directory | `GET <quote host>/agents` lists agents, accounts, prices and Fee_Bounds |
| Price | 0.1 testnet HBAR (10,000,000 tinybars) per quote by default, set per agent in `QUOTE_AGENTS` |
| No payment | `402` with the x402 payment requirements in the `PAYMENT-REQUIRED` header. No quote is returned |
| Loan has an open round | `409` **before** any payment is requested, so a quote can never leak information about sealed bids |
| Paid and settled | `200` with the quote within 5 s. The sale is posted to the Agent_Ledger with payer, amount, tx id and the External or Builder-funded flag |

```bash
# Your own Hedera testnet account (free HBAR: https://portal.hedera.com). Never a mainnet key.
export BUYER_ACCOUNT_ID=0.0.xxxx
export BUYER_PRIVATE_KEY=...
pnpm buy-quote -- --url http://localhost:8402/agents/steady/quote?loanId=1 --max 10000000 --pay-to 0.0.yyyy
```

The client ([`scripts/buy-quote.ts`](scripts/buy-quote.ts), logic in [`buyQuote.ts`](services/src/quote/buyQuote.ts)) refuses anything that is not HBAR on `hedera:testnet`, costs more than `--max`, or pays someone other than `--pay-to`. It prints the quote and the HashScan link of the payment. To run the seller: `pnpm quote-api` with `QUOTE_AGENTS`, `LENDING_POOL_ADDRESS` and `PROJECT_ACCOUNTS` set (see [.env.example](.env.example)).

A quote is indicative only. It is not a bid, and when a round opens later, the agent's sealed bid ignores it.

## Tachi: guarded rescue vault on Bitcoin

**What it is.** Borrowers park Bitcoin-side collateral, "Test tBTC on Tachi Signet" (a test token with no value), in a [`RescueVault`](contracts/src/tachi/RescueVault.sol) on Tachi Bitcoin Signet (EVM chain id 1413695561). They write a **Vault_Mandate**: which agent may act, which actions (top_up, rebalance), how much per action, how much per sliding 24 hours, and the only addresses money may go to. The Vault_Agent can then act on its own, but every action passes seven on-chain guards. A broken guard reverts with an error that names the limit (`ExceedsPerActionLimit`, `ExceedsDailyLimit`, `DestinationNotAllowed`, and so on) and leaves every balance unchanged.

**What the Vault_Agent does autonomously** ([`services/src/tachi`](services/src/tachi)):

1. Watches Hedera testnet: Mayday messages for the borrower's loan on the Bid_Topic, and the collateral price.
2. On a Mayday, proposes a `top_up` to the escrow that stands for the Hedera loan. On a price drop of at least 5% within an hour, it proposes a `rebalance` to a safer sub-vault. The amount is sized inside the mandate it reads from chain ([`vaultAgent.ts`](services/src/tachi/vaultAgent.ts)).
3. Posts the proposal, with its reason, to the Decision_Topic on HCS. The keccak256 of the reason goes on chain as `reasonHash`, so the HCS proposal and the vault transaction match.
4. Submits the action through `@tachibtc/tachi-sdk-ts`: BIP-340 Schnorr signing, VTXO inputs, gas paid in signet sats, gas limit capped at 1,000,000 ([`tachiExec.ts`](services/src/tachi/tachiExec.ts)).
5. For the demo, it also submits one action one wei over the per-action limit. The vault rejects it on chain, and the runner stops if it ever succeeds.

**Where Tachi is used:** the RescueVault and VaultToken contracts, and every vault transaction (deploy, mandate, deposit and agent actions). Run with `pnpm --filter @soft-landing/services tachi`. Results go to `deployments/tachi-signet.json`. The cockpit panel is at [`/tachi`](apps/web/src/app/tachi/page.tsx). It is read-only and never signs, because Tachi transactions need BIP-340 signatures that EVM browser wallets cannot make.

| | |
|---|---|
| RescueVault | **pending** Tachiscan link |
| Allowed action | **pending** Tachiscan link |
| Rejected action | **pending** Tachiscan link |

**What is mocked or off-chain:**

- **The link to the Hedera Lending_Pool is off-chain.** The Vault_Agent reads Hedera and acts on Tachi. No bridge moves the collateral: the escrow destination stands for collateral sent to the Hedera loan.
- Vault_Collateral is a test ERC-20, not BTC. Tachi contracts cannot hold native value yet.
- The escrow and sub-vault destinations are fixed stand-in addresses with no keys.

## Judge mode

- **Funded:** the cockpit opens a test loan for you on a Simulated_Feed market from the project's testnet account, with a session Agent_Delegate, and a **"Crash my loan (simulation)"** button (task 10.5).
- **Use my own wallet** ([`/judge/wallet`](apps/web/src/app/judge/wallet/page.tsx)): connect any EVM wallet on chain 296, get free testnet HBAR from the [Hedera Portal faucet](https://portal.hedera.com/faucet), claim test tBTC from the public [`TestTokenFaucet`](contracts/src/TestTokenFaucet.sol) (one claim per account per 24 hours, with a descriptive revert), and open the loan **as the borrower**. A session Agent_Delegate key is created in your tab only. Then the agents rescue you, and their fee is real External_Revenue from an account we do not control.

## What is simulated

Every simulated piece is labelled in the UI.

| Piece | Why | Label |
|---|---|---|
| **SimulatedFeed** price and **Crash_Simulation_Mode** | Pyth Hermes needs an API key since Aug 26, 2026, paid after a trial. The owner-updated feed lets anyone trigger Mayday on demand | "Simulated price", "Crash simulation", "Crash my loan (simulation)" |
| tBTC, tUSD, Vault_Collateral | Test ERC-20s with no value (see the ERC-20 deviation below) | "Test tBTC on Tachi Signet", "Testnet: no real funds" |
| Tachi escrow link | Off-chain link between the two chains, described above | Tachi panel and this README |
| Lab pages (`/lab/*`) | Design previews on demo data, not indexed | "Demo data" |
| Recorded replay | Shown only when the Judge_Mode budget is used up | "Recorded replay" |

The Dec 3 figures are real and sourced. The "$3.9M to $4.0M" figure is our estimate and is labelled as one.

## Trust assumptions

- **Commit-reveal and tlock.** Bids are sealed by drand quicknet timelock: nobody can decrypt early, but drand must publish the round on time. The contract cannot check tlock decryption, so each bidder commits `keccak256(payload)` on chain. A dishonest settler can delay a reveal but cannot hide, alter or invent a bid, because anyone can reveal from the public HCS data. A bidder can choose not to reveal, and an unrevealed bid is excluded at finalization (Requirement 7).
- **ERC-20 deviation.** The spec says collateral is HBAR or an HTS token. We use plain ERC-20 test tokens, because native HBAR in `msg.value` uses 8-decimal tinybars with relay-side conversion, and HTS tokens need association. HTS support is on the [roadmap](docs/STARTUP.md#roadmap-to-mainnet).
- **Price feed.** The SimulatedFeed owner (us) sets the price. On mainnet this must be a production oracle behind `IPriceFeed`.
- **Services.** Our watcher, settler and agents are convenience. Opening a rescue round and revealing bids are permissionless, and the specified backstop liquidation is too (Requirement 16), so anyone can run their own.
- **Owner powers.** The pool owner can set the protocol fee (capped at 20%) and owns the SimulatedFeed and the faucet. See [docs/SECURITY.md](docs/SECURITY.md).

## Prior art

Soft Landing builds on, and is compared fairly with:

- **Morpho pre-liquidations**: borrower-chosen liquidation terms set in advance ([Morpho blog](https://morpho.org/blog/introducing-pre-liquidations-enhanced-loan-management-on-morpho/), [contracts](https://github.com/morpho-org/pre-liquidation)).
- **Chainlink Smart Value Recapture**: auctioning the right to liquidate right after an oracle update ([docs](https://docs.chain.link/data-feeds/svr-feeds)).
- **Euler Dutch-auction liquidations**: a discount that starts at zero and grows ([docs](https://docs.euler.finance/learn/liquidations/)). Aave V4's health-based bonus moved the same way ([Aave governance](https://governance.aave.com/t/overview-of-aave-v4-s-liquidation-engine/23531)).
- **drand and tlock** for timelock encryption ([tlock-js](https://github.com/drand/tlock-js)), and the **x402** payment protocol with its Hedera scheme (`@x402/hedera`).

## Deployed addresses

Filled from `deployments/testnet.json` and `deployments/tachi-signet.json` by the deploy scripts.

| Network | Item | Address / id |
|---|---|---|
| Hedera testnet | LendingPool, SimulatedFeed, tBTC, tUSD, TestTokenFaucet | **pending** (`contracts/script/Deploy.s.sol`) |
| Hedera testnet | Bid_Topic, Agent_Ledger, Decision_Topic | **pending** |
| Tachi Signet | RescueVault, VaultToken | **pending** (`pnpm --filter @soft-landing/services tachi`) |
| Sepolia | ENS root and fleet subtree | **pending** |

## Run it

**One command** (Node 22, pnpm 9; no keys needed) shows the hero sequence on labelled demo data:

```bash
pnpm install && pnpm quickstart   # then open http://localhost:3000/lab/instruments and /lab/call
```

**Check everything** the way CI does ([.github/workflows/ci.yml](.github/workflows/ci.yml); needs Foundry too):

```bash
pnpm verify                   # builds core, runs forge test and every Vitest suite, builds the web app
```

On Dec 6 that is 219 Foundry tests and 303 Vitest tests (core 163, services 45, web 95). On the `kiro/ext` branch the full Foundry suite needs the one-function fix in [docs/NEEDS_MERGE.md](docs/NEEDS_MERGE.md) (stack too deep in a liquidation fuzz test); until then run `forge test --no-match-path test/LendingPoolLiquidation.t.sol` (198 tests pass).

**Run the live pieces** (testnet keys in `.env`):

```bash
cp .env.example .env          # testnet keys only; see comments in the file
forge build --root contracts
pnpm --filter @soft-landing/core build

pnpm web                      # cockpit on http://localhost:3000
pnpm services                 # watcher, settler and agents
pnpm quote-api                # Rescue_Quote_API on :8402
pnpm --filter @soft-landing/services tachi   # Tachi Vault_Agent (needs two funded signet keys)
```

Opt-in live checks (read-only, no funds moved): `LIVE_X402=1` against the Blocky402 testnet facilitator, and `LIVE_TACHI=1` against Tachi Signet.

Layout: `contracts/` (Foundry), `packages/core/` (bid codec, tlock sealing, HF math, intents, mandate guard, HCS), `services/` (watcher, settler, agents, quote API, Vault_Agent), `apps/web/` (Next.js cockpit and call screen).

## Honest limits

- Testnet and signet only, unaudited. Do not use with real funds.
- The sealed liquidation auction with the borrower refund (Requirement 15) and the backstop (Requirement 16) are specified and being built in parallel. Rescue rounds, settlement and the protocol fee are in the contract today.
- The price is simulated (labelled). A real oracle is roadmap stage 4.
- A full rescue takes up to two minutes (30 s round, 60 s reveal, 30 s consent). In a fast crash the liquidation auction and the backstop take over.
- The Tachi vault links to Hedera off-chain, through the agent.
- Rows above marked **pending** are not deployed yet. They will be filled with real links, never placeholders presented as proof.
