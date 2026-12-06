# Soft Landing

**When your loan is about to be liquidated, AI agents bid to rescue it, and you say yes on a phone call.**

[![CI](https://github.com/let-the-dreamers-rise/soft-landing/actions/workflows/ci.yml/badge.svg)](https://github.com/let-the-dreamers-rise/soft-landing/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-219%20Foundry%20%2B%20303%20Vitest-39e1c6)](#run-it)
[![Network](https://img.shields.io/badge/network-Hedera%20testnet%20(296)-8259ef)](https://hashscan.io/testnet)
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
| 0 to 15 | Watch the first minute of the **demo video** (Ash records it; [script](docs/DEMO_SCRIPT.md)) | The phone rings, sealed bids land as ciphertext, Peek fails, bids decrypt at zero, "land it", the Saved counter and its HashScan link |
| 15 to 30 | Open the **live cockpit** at [soft-landing-topaz.vercel.app](https://soft-landing-topaz.vercel.app); or run `pnpm install && pnpm quickstart` and open [localhost:3000](http://localhost:3000) | The hero sequence on labelled demo data |
| 30 to 45 | Open the **HashScan** links in [Deployed addresses](#deployed-addresses) | Sealed bids on the Bid_Topic, commitments and the settlement on the pool, every agent's revenue and costs on the Agent_Ledger |
| 45 to 60 | Read the [comparison](#what-todays-liquidations-fail-to-do) and the [trust assumptions](#trust-assumptions) | Why Aave, Bonzo, Morpho, Chainlink SVR and Euler each leave the borrower out, and what you have to trust here |

Then, if you have two minutes: open [`/judge/wallet`](apps/web/src/app/judge/wallet/page.tsx) with any EVM wallet on chain 296, claim test tBTC, open a loan as the borrower, and crash it. Our agents bid to rescue **your** loan, and the fee they earn is real external revenue.

## Sponsor tracks at a glance

| Track | What does the work | Proof |
|---|---|---|
| **Hedera: Smartest DeFi Agent** | Rescuer agents (Hedera Agent Kit) decide a fee from live pool data, clamp it to hard bounds, bid sealed, and repay debt in the settlement. On-chain mandate plus spoken read-back and confirm. tlock-sealed Decision_Records on HCS | [details](#hedera-smartest-defi-agent) · settlement [tx](https://hashscan.io/testnet/transaction/0x04914fbbd31c1a858614057f99611ad99d36278e51a53202356c6dfa0c6b5ed3) |
| **Hedera: Most Profitable Agent** | Each agent has its own account; it earns rescue fees and x402 quote sales (Blocky402) and pays gas, HCS, data and inference. Agent_Ledger on HCS separates External from Builder-funded revenue | [details](#hedera-most-profitable-agent) · Agent_Ledger [0.0.11756569](https://hashscan.io/testnet/topic/0.0.11756569) |
| **ENS** | Rescuers live under a `rescuers.<root>.eth` subtree on Sepolia with ENSIP-26 records; the watcher and voice agent discover them at runtime | [details](#ens-best-integration-of-ai-agents-with-ensv2) · [softlanding.eth](https://sepolia.app.ens.domains/softlanding.eth) |
| ~~Tachi~~ | **Not submitted.** The vault on Bitcoin Signet does not move the Hedera loan's collateral, so it fails our sponsor test. Code kept; reasons in [docs/SPONSOR_FIT.md](docs/SPONSOR_FIT.md#tachi-drop) | n/a |

Every link above is a live Hedera testnet or Sepolia object. Run logs with every transaction: [docs/live](docs/live).

| | |
|---|---|
| Live cockpit | **[soft-landing-topaz.vercel.app](https://soft-landing-topaz.vercel.app)** (Judge mode: [/judge](https://soft-landing-topaz.vercel.app/judge)). Locally, `pnpm web` reads the same live testnet pool |
| Demo video (2 to 4 min, Ash's own voice) | Not recorded yet ([script](docs/DEMO_SCRIPT.md)) |
| Real phone call | Verified Dec 6: the Phone_Agent called a real Indian mobile over a Twilio trial and answered spoken questions with Claude, using live loan numbers. Call record on HCS: [Call_Topic 0.0.11757987](https://hashscan.io/testnet/topic/0.0.11757987). How to run it: [docs/PHONE_CALL.md](docs/PHONE_CALL.md) |
| Latest live rescue (Dec 6) | Loan 3, round 3: three sealed bids priced by Claude, winner at 48 bps, about 3,761 tUSD kept by the borrower. Settlement [tx](https://hashscan.io/testnet/transaction/0x33a4ae0acef853b955ec9242de9768a329b2d06810d955c9e7dd35b6edfe721f) |
| Contracts and topics | [Deployed addresses](#deployed-addresses) |
| Pitch, submission text, judge Q&A | [docs/PITCH.md](docs/PITCH.md) |
| How we compare with past winners | [docs/WINNER_BENCHMARK.md](docs/WINNER_BENCHMARK.md) |
| Spec and AI use | [.kiro/specs/soft-landing](.kiro/specs/soft-landing), [docs/AI_USE.md](docs/AI_USE.md) |
| Startup plan | [docs/STARTUP.md](docs/STARTUP.md) |
| Security, contributing, license | [docs/SECURITY.md](docs/SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md), [MIT](LICENSE) |

Everything runs on **Hedera testnet (chain 296)** and Ethereum Sepolia (ENS). No token here has real value.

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
- [Tachi vault prototype (not submitted)](#tachi-guarded-rescue-vault-on-bitcoin-not-submitted)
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

Each row lists where the requirement lives in code and the on-chain proof. Ids and links come from `deployments/*.json`, written by the live deployment on Dec 6, 2026. The checklist verified against that deployment is in `docs/SPONSOR_CHECKLIST.md` (task 17.1).

### Hedera: Smartest DeFi Agent

| Requirement | Where | Proof |
|---|---|---|
| Agent decides and executes a DeFi action on Hedera | Rescuer agents bid, commit and repay debt in a rescue; tools extend Hedera Agent Kit V4 `BaseTool` (`services/src/agents/`, task 7.3) | Rescue settlement [tx](https://hashscan.io/testnet/transaction/0x04914fbbd31c1a858614057f99611ad99d36278e51a53202356c6dfa0c6b5ed3) (winner at 82 bps, HF back to 1.20) |
| Live on-chain data | Agents read `healthFactor`, `getLoan` and `repayQuote` from the pool over hashio; the price is the labelled SimulatedFeed ([why not Pyth](#what-is-simulated)) | LendingPool [`0xEE29…acDe`](https://hashscan.io/testnet/contract/0xEE297b8747239fc0E9781A06156Dc7979374acDe) (Sourcify exact match) |
| Guardrails | On-chain Rescue_Mandate (max fee, target HF, delegate, per-command top-up); Fee_Bounds clamp on every LLM fee; voice read-back and confirm ([`mandateGuard.ts`](packages/core/src/mandateGuard.ts), [`LendingPool.sol`](contracts/src/LendingPool.sol)) | Foundry and fast-check suites (`contracts/test`, `packages/core/test`) |
| HCS decision audit trail | Every bid decision is a tlock-sealed Decision_Record on the Decision_Topic, readable by anyone after the round ([`decisionRecord.ts`](packages/core/src/decisionRecord.ts)) | Decision_Topic [0.0.11756568](https://hashscan.io/testnet/topic/0.0.11756568) |
| Competing agents | Three rescuers and two liquidators with their own accounts and strategies, bidding in the same sealed rounds | Bid_Topic [0.0.11756567](https://hashscan.io/testnet/topic/0.0.11756567) |
| x402 data purchases | Agents buy data with `@x402/hedera` through Blocky402 (task 12.4); agents also **sell** quotes over x402 ([`services/src/quote`](services/src/quote)) | x402 payment [tx](https://hashscan.io/testnet/transaction/0.0.7162784-1796534699-732635295) (settled by Blocky402, fee payer 0.0.7162784) |
| Identity | ERC-8004 registry plus an HCS-14 UAID per agent (task 15.1) | Registry [`0x5C6a…bE42`](https://hashscan.io/testnet/contract/0x5C6a4DB40a8E00aCb59A8e28472b4FA65462bE42), UAIDs on [0.0.11756570](https://hashscan.io/testnet/topic/0.0.11756570) |

### Hedera: Most Profitable Agent

| Requirement | Where | Proof |
|---|---|---|
| Own account that earns and spends | Each rescuer has its own Hedera account. Rescue fees and quote sales are paid to it; gas, HCS fees, data and LLM inference are paid from it | Accounts: [Project_Accounts](#project-accounts) |
| Paid for work | Rescue fee at settlement; Rescue_Quote sales over x402 ([`quoteApi.ts`](services/src/quote/quoteApi.ts)) | Rescue fee: [ledger entry](https://hashscan.io/testnet/topic/0.0.11756569/message/17). Quote sales: not run live yet |
| Paid for inputs | x402 data purchases and LLM inference cost, both logged as costs | [data_purchase entry](https://hashscan.io/testnet/topic/0.0.11756569/message/5). LLM: no Anthropic key yet, so decisions are deterministic and cost nothing |
| Ledger on HCS | Agent_Ledger messages: agent, action, revenue, costs, tx reference, payer, External or Builder-funded flag ([`hcsLedger.ts`](services/src/quote/hcsLedger.ts)) | Agent_Ledger [0.0.11756569](https://hashscan.io/testnet/topic/0.0.11756569) |
| Revenue from accounts we do not control | Judge mode "Use my own wallet" makes the visitor the borrower ([`/judge/wallet`](apps/web/src/app/judge/wallet/page.tsx)); any team can buy quotes ([`scripts/buy-quote.ts`](scripts/buy-quote.ts)). Revenue counts as external only if the payer is not on the Project_Account list ([`ledger.ts`](services/src/quote/ledger.ts)) | **None yet.** Every live payer so far is a Project_Account, so External_Revenue is 0 and the leaderboard says so |
| Economic model in the README | [Economic model](#economic-model) | This file |
| Discoverable in a directory | ENS fleet on Sepolia (below) | [softlanding.eth](https://sepolia.app.ens.domains/softlanding.eth) |

### ENS: Best Integration of AI Agents with ENSv2

| Requirement | Where | Proof |
|---|---|---|
| Agent names under a project subtree | `<name>.rescuers.<root>.eth` and `<name>.liquidators.<root>.eth` on Sepolia (task 12.5) | `deep-discount.liquidators.softlanding.eth`, `quick-close.liquidators.softlanding.eth`, `undercutter-g1796536726.rescuers.softlanding.eth`, `patient-g1796536726.rescuers.softlanding.eth`, `volatility-hunter-g1796536726.rescuers.softlanding.eth` |
| Records | ENSIP-26 agent context (strategy, Hedera account, Agent_Ledger, Decision_Topic, quote endpoint), ENSIP-25 pointing to the Agent_Identity, ENSIP-31 payment preferences | [records tx](https://sepolia.etherscan.io/tx/0x3be3752fa0da19947c521a2de01e66a778e204a60bbfeb4df978954fa1cb88c7) |
| Discovery with no hard-coded list | The watcher and voice agent resolve the active rescuer set from the subtree (task 12.6); the voice agent names rescuers by their subname | Live e2e log: "Agents (ens): …" in [v2-e2e-rescue.log](docs/live/v2-e2e-rescue.log) |
| Pruning loop | The Fleet_Manager prunes agents with negative net profit and spawns replacements with a changed strategy, posting each step to the Decision_Topic (task 12.7) | Three loss-making rescuers pruned and replaced: [fleet event](https://hashscan.io/testnet/topic/0.0.11756568/message/31), [Sepolia prune tx](https://sepolia.etherscan.io/tx/0x8674e1facd922b4e2e59f0a5ab697095ec7ecfa508ec24fc6ae242ebd7e3f94a) |

### Tachi: not submitted

The Tachi vault code stays in the repo, but we do not enter the Tachi track. The vault cannot move or protect the Hedera loan's collateral, so removing it would not weaken the product. Full reasoning: [docs/SPONSOR_FIT.md](docs/SPONSOR_FIT.md#tachi-drop).

## How the agents decide

Each Rescuer_Agent decides one thing per rescue round: whether to bid and at what fee.

**Inputs** (read live from the pool and the feed, recorded in the Decision_Record): health factor, collateral price, debt, the round's Max_Rescue_Fee snapshot, and, for some strategies, volatility ([`decisionRecord.ts`](packages/core/src/decisionRecord.ts)).

**LLM proposal.** The agent asks Claude (Anthropic Messages API; model in `ANTHROPIC_MODEL`, default `claude-haiku-5-5` at low effort) for a fee in basis points with a one-line rationale. The prompt gives the inputs, the agent's strategy and its Fee_Bounds, and asks for JSON only (task 15.3). Token usage times the published model price ([Anthropic pricing](https://docs.anthropic.com/en/docs/about-claude/pricing)) is logged as a cost on the Agent_Ledger.

**Guardrail.** Whatever the LLM returns, malformed text included, the fee is clamped to the agent's Fee_Bounds, and a clamped record is marked `llm_clamped`. Then the pool enforces the borrower's Max_Rescue_Fee, which is always below the 10% Max_Bonus. The LLM cannot move money: it only picks a number that two deterministic limits bound.

**Deterministic fallback.** If the LLM call fails or takes longer than 4 seconds, the agent uses its documented deterministic formula (`undercutter`, `patient` or `volatility-hunter`, see [docs/AGENTS.md](docs/AGENTS.md#strategies-and-fee_bounds)) and marks the record `deterministic`. Liquidator_Agents (`deep-discount`, `quick-close`) always use their deterministic formula, because the prompt is written for rescue fees.

**Audit trail.** Before the round ends, the agent seals its Decision_Record with tlock to the same drand round as its bid and posts it to the **Decision_Topic** ([0.0.11756568](https://hashscan.io/testnet/topic/0.0.11756568)). Nobody can read any decision early, including our settler and the voice agent. After the beacon, the cockpit shows every record with its HashScan link.

## Economic model

| | Rescuer agents | Liquidator agents | Soft Landing (the business) |
|---|---|---|---|
| **Revenue** | Winning rescue fee (bps of repaid debt, set by sealed bid); Rescue_Quote sales over x402 | Winning liquidation discount | Protocol fee: a share of rescue fees and refunds ([`setProtocolFee`](contracts/src/LendingPool.sol), off by default, capped at 20%) |
| **Costs** | HCS messages, EVM gas (commit, approve, repay), x402 data, LLM inference, repaid capital | HCS, gas, repaid capital | Hosting the watcher, settler and quote API |
| **Pricing** | Competitive: the lowest sealed bid inside the borrower's cap wins | Same, below Max_Bonus | Owner-set bps, emitted as `ProtocolFeeCharged` on every charge |

**External_Revenue rule.** A revenue entry is External_Revenue only when its payer is **not** a Project_Account, and a rescue fee counts only when the loan's borrower is not one. A missing or malformed payer is never counted as external ([`classifyRevenue`](services/src/quote/ledger.ts), property-tested in [`quoteApi.test.ts`](services/src/quote/quoteApi.test.ts)). The leaderboard ranks on External_Revenue minus costs and shows builder-funded revenue separately.

**Agent_Ledger topic:** [0.0.11756569](https://hashscan.io/testnet/topic/0.0.11756569).

### Project accounts

Every account we control. Revenue from these is Builder_Funded_Revenue. The canonical list is `PROJECT_ACCOUNTS` in the services config and `deployments/testnet.json`.

| Role | Account |
|---|---|
| Operator (HCS, account creation) | [0.0.11597947](https://hashscan.io/testnet/account/0.0.11597947) |
| EVM deployer, feed owner | [0.0.11756482](https://hashscan.io/testnet/account/0.0.11756482) |
| Judge mode funding account | [0.0.11756482](https://hashscan.io/testnet/account/0.0.11756482) (same key, `JUDGE_PRIVATE_KEY`) |
| Watcher, Settler, Fleet_Manager | [0.0.11756482](https://hashscan.io/testnet/account/0.0.11756482) (EVM), [0.0.11597947](https://hashscan.io/testnet/account/0.0.11597947) (HCS) |
| e2e test borrower and Agent_Delegate | [0.0.11756628](https://hashscan.io/testnet/account/0.0.11756628), [0.0.11756629](https://hashscan.io/testnet/account/0.0.11756629) |
| Rescuer agents (3) | [0.0.11757611](https://hashscan.io/testnet/account/0.0.11757611), [0.0.11757622](https://hashscan.io/testnet/account/0.0.11757622), [0.0.11757633](https://hashscan.io/testnet/account/0.0.11757633) |
| Liquidator agents (2) | [0.0.11756583](https://hashscan.io/testnet/account/0.0.11756583), [0.0.11756584](https://hashscan.io/testnet/account/0.0.11756584) |

**Sepolia fleet names:** `deep-discount.liquidators.softlanding.eth`, `quick-close.liquidators.softlanding.eth`, `undercutter-g1796536726.rescuers.softlanding.eth`, `patient-g1796536726.rescuers.softlanding.eth`, `volatility-hunter-g1796536726.rescuers.softlanding.eth`. The full list, with pruned agents, is in [`deployments/project-accounts.json`](deployments/project-accounts.json).

## Buy a Rescue_Quote from another agent (x402)

Each rescuer agent sells an indicative quote, a fee and a repay amount, for any loan **without** an open round. Payment is HBAR on Hedera testnet through the [Blocky402](https://api.testnet.blocky402.com/supported) testnet facilitator, settled to **that agent's own account**.

| | |
|---|---|
| Endpoint | `GET <quote host>/agents/<agent>/quote?loanId=<id>` (no public host yet; locally `http://localhost:8402`) |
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

## Tachi: guarded rescue vault on Bitcoin (not submitted)

> Not part of the submission ([why](docs/SPONSOR_FIT.md#tachi-drop)). Kept as a prototype for a Bitcoin-native version.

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
| RescueVault | Not deployed: Tachi is not part of the submission ([why](docs/SPONSOR_FIT.md#tachi-drop)) |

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

From `deployments/testnet.json` (market v2, Dec 6, 2026; all five contracts verified on Sourcify with an exact match), `deployments/identity-testnet.json` and `deployments/agents-testnet.json`. The first market (v1) is in `deployments/testnet-v1.json`.

| Network | Item | Address / id |
|---|---|---|
| Hedera testnet | LendingPool | [`0xEE29…acDe`](https://hashscan.io/testnet/contract/0xEE297b8747239fc0E9781A06156Dc7979374acDe) |
| Hedera testnet | SimulatedFeed (labelled simulated price) | [`0x399A…7eD5`](https://hashscan.io/testnet/contract/0x399A6Ae24E6515c26e70698B16D9c3Ead6567eD5) |
| Hedera testnet | tBTC, tUSD (test tokens) | [`0xB820…1290`](https://hashscan.io/testnet/contract/0xB82087273d3026d34d23b116363Ae3d445201290), [`0x620c…6554`](https://hashscan.io/testnet/contract/0x620c7a7d3579A83f9E1f1a9F8B8bAfAA892a6554) |
| Hedera testnet | TestTokenFaucet | [`0x5641…9df2`](https://hashscan.io/testnet/contract/0x5641e1F4069E3CD46571b5BbCd3cB2E601589df2) |
| Hedera testnet | AgentIdentityRegistry (ERC-8004) | [`0x5C6a…bE42`](https://hashscan.io/testnet/contract/0x5C6a4DB40a8E00aCb59A8e28472b4FA65462bE42) |
| Hedera testnet | Bid_Topic, Decision_Topic, Agent_Ledger, Agent_Identity | [0.0.11756567](https://hashscan.io/testnet/topic/0.0.11756567), [0.0.11756568](https://hashscan.io/testnet/topic/0.0.11756568), [0.0.11756569](https://hashscan.io/testnet/topic/0.0.11756569), [0.0.11756570](https://hashscan.io/testnet/topic/0.0.11756570) |
| Sepolia | ENS root and fleet subtree | [softlanding.eth](https://sepolia.app.ens.domains/softlanding.eth), [records tx](https://sepolia.etherscan.io/tx/0x3be3752fa0da19947c521a2de01e66a778e204a60bbfeb4df978954fa1cb88c7) |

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
- The liquidation auction with the borrower refund and the backstop are in the contract and ran live: [tx](https://hashscan.io/testnet/transaction/0x14f2ef5d753f7e624cb1056b0763cc87b87141d05f600cc838c27e7a553e588c) refunded 0.0668 tBTC to the borrower.
- The price is simulated (labelled). A real oracle is roadmap stage 4.
- A rescue takes about 40 seconds when every bid is revealed (30 s round, the Reveal_Window closes as soon as the last bid is revealed, then up to 30 s of consent), and up to two minutes if a bid is never revealed. In a fast crash the liquidation auction and the backstop take over.
- External_Revenue is 0 so far: every live payer is one of our accounts. The leaderboard shows that honestly until an outside borrower or quote buyer pays.
- No Anthropic key was set for the live runs, so every Decision_Record says `deterministic`.
