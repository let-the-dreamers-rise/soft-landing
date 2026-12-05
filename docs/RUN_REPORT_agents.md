# Run report: agents worktree (branch `kiro/agents`, tasks 12 and 15)

There was no `.env` in this worktree, so no Hedera operator key, Sepolia key or Anthropic key. All code, tests and scripts are written. Nothing was written to Hedera testnet or Sepolia. The crash replay used real mainnet data through read-only calls only. No money was spent and nothing was pushed.

## Done (implemented, tests pass, ticked in tasks.md)

| Task | What | Where | Tests |
|---|---|---|---|
| 12.1* | Crash_Replay from real chain logs: 4,147 Morpho cbBTC/USDC liquidations on Base over Dec 3 UTC, **$92.08M repaid, which matches Sentora's $92.1M**; Aave v3 on Ethereum, Base and Arbitrum (1,885, $74.9M). The busiest 2 h (11:09 to 13:09 UTC) has per-contract counts, totals, block ranges and 8 explorer links. Arbitrum values are labelled Estimate because the RPC has no archive state. | `services/src/replay`, `services/scripts/crash-replay.ts`, `apps/web/src/data/crashReplay.json`, `/crash` | `services/test/crashReplay.test.ts`, `apps/web/src/components/crash/crashReplay.test.ts` |
| 12.3 | Leaderboard from Agent_Ledger messages only: External_Revenue minus costs, Builder-funded shown apart, HashScan links | `packages/core/src/leaderboard.ts`, `/agents` | `services/test/economy.test.ts` |
| 12.7 | Fleet_Manager: Pruning_Window from Decision_Records, prune negatives, spawn a mutated replacement with a new account, post fleet events with the Sepolia tx | `services/src/agents/fleet.ts`, `services/scripts/fleet-manager.ts` | `economy.test.ts` |
| 12.8 | fast-check model tests: leaderboard net profit for any ledger; pruning selects exactly the negative agents | `services/test/economy.test.ts` | 300 runs each |
| 15.3 | LLM fee decision: Claude proposes a fee, code clamps it to Fee_Bounds and the round cap and marks the clamp, a 4 s timeout or failure falls back to the deterministic strategy, and the source is recorded | `services/src/agents/strategy.ts`, `llm.ts` | `services/test/strategy.test.ts` |
| 15.4 | fast-check: Decision_Record round trip; fee within bounds for any LLM output, including malformed text | `packages/core/test/decisionRecord.test.ts`, `strategy.test.ts` | pass |
| 15.5 | Decision panel: ciphertext until the drand round, decrypted in the browser at zero; shows inputs, fee or no-bid, source, rationale, model cost and the HashScan link | `apps/web/src/components/agents/DecisionPanel.tsx` | `apps/web/src/lib/agents/view.test.ts`; checked at 360 and 1440 px on `/lab/agents` (fixture data, labelled) |

## Code complete but not ticked: blocked on secrets

Each of these needs a live testnet action that this run could not perform. The steps are in `docs/NEEDS_ASH.md`.

| Task | Built and tested | Blocked on |
|---|---|---|
| 12.2 Agent_Ledger | `ledger.ts`: entries with payer and `external`/`builder_funded` flag from the Project_Account list; `agents:setup` creates one funded account per agent; agents pay HCS, x402 and inference from their own accounts (`inference.ts`, `rescuer.ts`) | `OPERATOR_ID`/`OPERATOR_KEY` to create the accounts and topic and post entries |
| 12.4 x402 | x402 data desk (BTC volatility from Coinbase candles, HBAR on `hedera:testnet`, Blocky402) and agent buyer with a 0.1 HBAR spend cap; ledger `data_purchase` cost; LLM inference paid in HBAR. Checked live: Blocky402 lists `hedera:testnet` and the desk answers 402. End-to-end payment tested with an offline facilitator. | Funded agent accounts to make a real payment |
| 12.5 ENS fleet | ENSIP-26/25/31 records (ERC-7930 matches the ENSIP-31 vectors), ENSv2 Permissioned Resolver multicall, `ens:fleet` script, ENS names on `/agents` | `SEPOLIA_PRIVATE_KEY` and a hand-registered `ENS_ROOT` |
| 12.6 ENS discovery | `resolveFleet` (core) and `FleetDirectory` with the "Cached ENS data" fallback on disk; the UI uses it with localStorage | Sepolia names (12.5). The Watcher (task 7.1) and the Voice_Agent belong to other runs and still need to call `FleetDirectory`. |
| 15.1 Agent_Identity | ERC-8004 `AgentIdentityRegistry.sol` (9 Foundry tests including fuzz), deploy script, HCS-14 UAID, `identity:register` script, HashScan links in the UI | `EVM_PRIVATE_KEY` to deploy and verify on chain 296 |
| 15.2 Decision_Topic | Record codec, tlock sealing to the bid's drand round, refusal to post after the end time, `rescuer.ts` round flow; `agents:setup` creates the topic | Operator key to create the topic and post |

Parent tasks 12 and 15 stay unticked until those land.

## Changes outside services/agents (kept small)

- `packages/core`: new HCS message types (`sealed_decision`, `fleet_event`, `agent_identity`), optional `payer`/`revenueKind` on ledger messages (old messages stay valid), and shared `agentTypes.ts`, `leaderboard.ts`, `agentFleet.ts` so the UI and services use the same code.
- `contracts`: `AgentIdentityRegistry.sol`, its test, `DeployIdentity.s.sol`.
- `apps/web`: new routes `/agents`, `/crash`, `/lab/agents` and their components. No shared component was edited, so there are no header links yet (noted in NEEDS_ASH).
- `services/package.json`: deps (`@x402/*`, `tlock-js`, `tsx`, `vitest`), scripts; `services/vitest.config.ts`, `tsconfig.scripts.json`.
- `.env.example`: new variables. `docs/AGENTS.md`: the source for README sections 13.6 and 13.7.

## Notes for merging

- The services entry point (7.4) should call `runRescuerRound()` from `services/src/agents/index.ts` on each Mayday, passing `placeBid` from the 7.3 seal-and-post tool.
- Liquidator accounts (`deep-discount`, `quick-close`) are created by `agents:setup` for the ENS liquidators subtree; task 11.3 can reuse them.
- Assumption: the ENS App on Sepolia gives a newly registered name an ENSv2 Permissioned Resolver. `ens:fleet` reads the resolver from ENS and refuses to run without one.
