# Sponsor-qualification checklist (task 17.1)

Checked on Dec 6, 2026 against the live deployment on Hedera testnet and Sepolia. Every line has a link or says `blocked: X`. Nothing is marked as passing without proof. Why each partner is in or out: [SPONSOR_FIT.md](SPONSOR_FIT.md).

Submitted partners: **Hedera** (Smartest DeFi Agent, Most Profitable Agent) and **ENS**. **Tachi is not submitted.**

## Event rules

| Requirement | Status |
|---|---|
| At most three partners | Two: Hedera and ENS |
| Video 2 to 4 minutes, normal speed, Ash's own voice | blocked: Ash records it ([DEMO_SCRIPT.md](DEMO_SCRIPT.md)) |
| Live demo URL | [soft-landing-topaz.vercel.app](https://soft-landing-topaz.vercel.app) (Vercel, deployed Dec 6) |

## Hedera: Smartest DeFi Agent

| Requirement | Proof |
|---|---|
| Agent decides and executes a DeFi action on Hedera | Rescue settled by the winning agent's repay: [tx](https://hashscan.io/testnet/transaction/0x04914fbbd31c1a858614057f99611ad99d36278e51a53202356c6dfa0c6b5ed3); liquidation: [tx](https://hashscan.io/testnet/transaction/0x14f2ef5d753f7e624cb1056b0763cc87b87141d05f600cc838c27e7a553e588c) |
| Contracts deployed and source-verified | [LendingPool](https://hashscan.io/testnet/contract/0xEE297b8747239fc0E9781A06156Dc7979374acDe), [SimulatedFeed](https://hashscan.io/testnet/contract/0x399A6Ae24E6515c26e70698B16D9c3Ead6567eD5), [faucet](https://hashscan.io/testnet/contract/0x5641e1F4069E3CD46571b5BbCd3cB2E601589df2), [tBTC](https://hashscan.io/testnet/contract/0xB82087273d3026d34d23b116363Ae3d445201290), [tUSD](https://hashscan.io/testnet/contract/0x620c7a7d3579A83f9E1f1a9F8B8bAfAA892a6554): Sourcify exact match |
| README: setup, architecture, how the agent decides | README "Run it", "How it works", "How the agents decide"; [AGENTS.md](AGENTS.md) |
| Live on-chain data | Agents read HF, debt and the round cap from the pool on each Mayday. The price is the **labelled** SimulatedFeed (Pyth Hermes needs a key: [SPIKE.md](../SPIKE.md)) |
| Guardrails | On-chain mandate (fee cap, target HF, delegate); Fee_Bounds clamp on every LLM answer (fast-check); voice read-back and confirm |
| HCS decision audit trail | Sealed Decision_Records on [0.0.11756568](https://hashscan.io/testnet/topic/0.0.11756568) |
| Competing agents | Three rescuers and two liquidators in the same sealed rounds: [Bid_Topic](https://hashscan.io/testnet/topic/0.0.11756567) |
| x402 data purchases | [payment](https://hashscan.io/testnet/transaction/0.0.7162784-1796534699-732635295), [ledger entry](https://hashscan.io/testnet/topic/0.0.11756569/message/5) |
| Agent identity (ERC-8004 / HCS-14) | [Registry](https://hashscan.io/testnet/contract/0x5C6a4DB40a8E00aCb59A8e28472b4FA65462bE42) (verified), UAIDs on [0.0.11756570](https://hashscan.io/testnet/topic/0.0.11756570) |
| LLM decisions | blocked: `ANTHROPIC_API_KEY` not set, so live records say `deterministic` (the fallback the spec requires) |

## Hedera: Most Profitable Agent

| Requirement | Proof |
|---|---|
| Own account that earns and spends | e.g. [0.0.11757611](https://hashscan.io/testnet/account/0.0.11757611) (rescuer), [0.0.11756584](https://hashscan.io/testnet/account/0.0.11756584) (liquidator) |
| Paid for work | [rescue fee entry](https://hashscan.io/testnet/topic/0.0.11756569/message/17), [liquidation entry](https://hashscan.io/testnet/topic/0.0.11756569/message/18) |
| Paid for inputs | x402 data costs on the [Agent_Ledger](https://hashscan.io/testnet/topic/0.0.11756569) |
| Ledger on HCS | [Agent_Ledger 0.0.11756569](https://hashscan.io/testnet/topic/0.0.11756569) |
| External_Revenue from non-builder accounts | **blocked: no outside payer yet.** Every live payer is a Project_Account, so the leaderboard shows External_Revenue 0. Needs one outside borrower (`/judge/wallet`) or quote buyer (`pnpm buy-quote`) |
| README economic model | README "Economic model", [AGENTS.md](AGENTS.md#economic-model) |
| Discoverable in a directory | ENS fleet below |

## ENS

| Requirement | Proof |
|---|---|
| Subtree names on Sepolia, resolving | [softlanding.eth](https://sepolia.app.ens.domains/softlanding.eth); `ens:fleet` resolves all five agents after writing ([records tx](https://sepolia.etherscan.io/tx/0x3be3752fa0da19947c521a2de01e66a778e204a60bbfeb4df978954fa1cb88c7)) |
| Discovery from ENS, no hard-coded list | Live rescue ran with the ENS-listed agents: "Agents (ens): …" in [v2-e2e-rescue.log](live/v2-e2e-rescue.log); `pnpm services` re-reads ENS every minute |
| ENSIP-25, ENSIP-26, ENSIP-31 records | Written in the records tx above ([`agentFleet.ts`](../packages/core/src/agentFleet.ts)) |
| Pruning loop shown | Three losing rescuers replaced: [prune tx](https://sepolia.etherscan.io/tx/0x8674e1facd922b4e2e59f0a5ab697095ec7ecfa508ec24fc6ae242ebd7e3f94a), [fleet events](https://hashscan.io/testnet/topic/0.0.11756568/message/31) |
| Live demo URL | [soft-landing-topaz.vercel.app](https://soft-landing-topaz.vercel.app) |

## Tachi

Not submitted ([why](SPONSOR_FIT.md#tachi-drop)).
