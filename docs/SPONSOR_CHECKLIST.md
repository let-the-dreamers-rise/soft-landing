# Sponsor-qualification checklist (task 17.1)

Checked on 2026-12-06 against the code on `main`. **There is no live deployment yet**: no Hedera operator key, EVM key, Sepolia key or Tachi keys were available to the build runs (see [NEEDS_ASH.md](NEEDS_ASH.md)). Every line that needs a live link is marked `blocked: X`. Nothing here is marked as passing without proof. Re-run this checklist after the deploy and replace each `blocked` with its link.

Legend: **code** = implemented and covered by tests in the repo; **live** = the on-chain or hosted proof a judge can click.

## Event rules

| Requirement | Code | Live |
|---|---|---|
| Three sponsors only: Hedera, ENS, Tachi | README "Sponsor tracks" lists exactly these | n/a |
| Every video 2 to 4 minutes, normal speed, Ash's own voice | Script: [DEMO_SCRIPT.md](DEMO_SCRIPT.md) (about 3:30) | blocked: Ash records the video |

## Hedera: Smartest DeFi Agent

| Requirement | Code | Live |
|---|---|---|
| Agent decides and executes a DeFi action on Hedera | Rescuer agents bid, approve and repay through the pool: [`bidder.ts`](../services/src/agents/bidder.ts), [`tools.ts`](../services/src/agents/tools.ts) (Agent Kit V4 `BaseTool`s), [`LendingPool.sol`](../contracts/src/LendingPool.sol) `accept` / `settleAuto` | blocked: settlement tx on HashScan needs `EVM_PRIVATE_KEY`, operator and agent keys. Local proof: `pnpm e2e:local` (SPIKE.md) |
| README: setup, architecture, how the agent decides | README "Run it", "How it works", "How the agents decide"; [AGENTS.md](AGENTS.md) | Decision_Topic id: blocked: `agents:setup` needs the operator key |
| Live oracle or on-chain data | Agents read HF, debt, price and the round cap from the pool on each Mayday; volatility is bought over x402 from Coinbase candles ([`marketData.ts`](../services/src/data/marketData.ts)). The price is the labelled SimulatedFeed: Pyth Hermes returned HTTP 401 without a key (SPIKE.md) | blocked: deploy |
| Guardrails | On-chain Rescue_Mandate (fee cap, target HF, per-command top-up); voice read-back and spoken confirm ([`mandateGuard.ts`](../packages/core/src/mandateGuard.ts)); Fee_Bounds clamp on every LLM answer ([`strategy.ts`](../services/src/agents/strategy.ts), fast-check tested) | blocked: deploy |
| HCS decision audit trail | tlock-sealed Decision_Record per bid and no-bid, posted before the round end ([`decisions.ts`](../services/src/agents/decisions.ts)); decrypted in the cockpit at zero ([`DecisionPanel.tsx`](../apps/web/src/components/agents/DecisionPanel.tsx)) | blocked: Decision_Topic needs the operator key |
| Competing agents | Three rescuers and two liquidators with distinct accounts and strategies; lowest sealed bid wins | blocked: agent accounts need `agents:setup` |
| x402 data purchases | Agents buy volatility from the x402 data desk via Blocky402 from their own accounts, 0.1 HBAR cap per payment ([`x402Buyer.ts`](../services/src/agents/x402Buyer.ts)); the desk starts with `pnpm services` | blocked: funded agent accounts. Blocky402 lists `hedera:testnet` (checked live, read-only) |
| HCS-14 or ERC-8004 identity | ERC-8004 [`AgentIdentityRegistry.sol`](../contracts/src/AgentIdentityRegistry.sol) (Foundry tests) and HCS-14 UAIDs ([`identity.ts`](../services/src/agents/identity.ts)) | blocked: registry deploy and source verification need `EVM_PRIVATE_KEY` |

## Hedera: Most Profitable Agent

| Requirement | Code | Live |
|---|---|---|
| Own account that earns and spends | One ECDSA Hedera account per agent from `agents:setup`; the agent's own client pays its HCS, x402 and inference costs | blocked: operator key |
| At least one payment received for work and one paid for inputs | Received: rescue fee in the settlement, posted as `rescue_fee` revenue by [`earnings.ts`](../services/src/agents/earnings.ts); Rescue_Quote sales over x402 ([`quoteApi.ts`](../services/src/quote/quoteApi.ts)). Paid: x402 data and LLM inference ([`inference.ts`](../services/src/agents/inference.ts)) | blocked: funded accounts and a settled round |
| Ledger on HCS viewable on HashScan | Agent_Ledger messages with payer and `revenueKind` ([`ledger.ts`](../services/src/agents/ledger.ts), schema in [`hcs.ts`](../packages/core/src/hcs.ts)) | blocked: Agent_Ledger topic id |
| External_Revenue from non-builder accounts | Revenue is flagged by the Project_Account list; the leaderboard ranks on External_Revenue minus costs and shows builder-funded revenue apart ([`leaderboard.ts`](../packages/core/src/leaderboard.ts), `/agents`). External sources: visitor-owned loans (`/judge/wallet`) and other teams' quote purchases ([`scripts/buy-quote.ts`](../scripts/buy-quote.ts)) | blocked: needs at least one real external payer. Judge loans are borrowed by the project account, so their fees count as builder-funded, never external |
| README economic model | README "Economic model", [AGENTS.md](AGENTS.md) | topic ids and account list: blocked: deploy |
| ENS directory discoverability | See ENS below | blocked: Sepolia key |
| Identity | See ERC-8004 above | blocked: deploy |

## ENS (ENSv2, AI agents)

| Requirement | Code | Live |
|---|---|---|
| Subtree names registered on Sepolia and resolving | `<name>.rescuers.<root>.eth` and `<name>.liquidators.<root>.eth` written by [`ens-fleet.ts`](../services/scripts/ens-fleet.ts) | blocked: `SEPOLIA_PRIVATE_KEY` and a hand-registered `ENS_ROOT` |
| Discovery from ENS, no hard-coded agent list | `pnpm services` runs only the agents the ENS fleet lists ([`selectActiveAgents`](../services/src/config.ts), tested); the cockpit and the voice agent name bidders from the fleet ([`useAgentEconomy.ts`](../apps/web/src/lib/agents/useAgentEconomy.ts)). Fallback: last resolved set, labelled "Cached ENS data" | blocked: Sepolia names |
| ENSIP-25, ENSIP-26, ENSIP-31 records | [`agentFleet.ts`](../packages/core/src/agentFleet.ts) (ERC-7930 encoding matches the ENSIP-31 vectors in tests) | blocked: Sepolia names |
| Pruning loop shown | Fleet_Manager prunes negative-profit agents and spawns a mutated replacement, posting each event ([`fleet.ts`](../services/src/agents/fleet.ts), [`fleet-manager.ts`](../services/scripts/fleet-manager.ts)); fast-check tested | blocked: needs a live ledger window |
| Live demo URL working | `next build` passes; layout checked at 360 and 1440 px by Playwright | blocked: Vercel deploy (Ash) |

## Tachi (agentic app on Bitcoin)

| Requirement | Code | Live |
|---|---|---|
| RescueVault deployed on signet | [`RescueVault.sol`](../contracts/src/tachi/RescueVault.sol), deploy script, every tx under 1,000,000 gas (Foundry tests); Vault_Agent and runner in [`services/src/tachi`](../services/src/tachi) | blocked: two funded Tachi Signet keys (`TACHI_BORROWER_KEY`, `TACHI_AGENT_KEY`) |
| One allowed and one rejected action with signet.tachibtcscan.com links | `pnpm --filter @soft-landing/services tachi` submits both and writes `deployments/tachi-signet.json` | blocked: same keys |
| README section | README "Tachi: guarded rescue vault on Bitcoin" | n/a |
| `docs/SECURITY.md` | [SECURITY.md](SECURITY.md) | n/a |

## Verdict

The code for every sponsor requirement is in the repo and tested. **No sponsor track qualifies yet**, because each one needs live proof that only a deploy can produce. The order to unblock them is in [NEEDS_ASH.md](NEEDS_ASH.md) and [RUN_REPORT.md](RUN_REPORT.md).
