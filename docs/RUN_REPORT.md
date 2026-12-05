# Run report (main)

Branch `main`, Dec 6, 2026. Not pushed. No mainnet, no money spent: every network action was a read, a dry-run simulation, or a local anvil chain with chain id 296.

This run did tasks 1 to 8 and 11, merged the three parallel runs (`kiro/ui`, `kiro/ext`, `kiro/agents`) into `main`, wired their pieces together, and wrote the sponsor checklist. The other runs' own reports are kept: [RUN_REPORT_ui.md](RUN_REPORT_ui.md), [RUN_REPORT_ext.md](RUN_REPORT_ext.md), [RUN_REPORT_agents.md](RUN_REPORT_agents.md).

**Status in one line:** 78 of 101 checkboxes in `tasks.md` are ticked. Every open item is blocked on a secret, a deploy output, or something only Ash can do. The code for all of them is written and tested.

## Test status on `main`

| Suite | Command | Result |
|---|---|---|
| Contracts | `cd contracts && forge test` | 228 passed, 14 suites |
| Core | `pnpm --filter @soft-landing/core test` | 177 passed, 1 skipped (live drand check) |
| Services | `pnpm --filter @soft-landing/services test` | 129 passed, 2 skipped (live Blocky402 and Tachi checks, opt-in with `LIVE_X402=1`, `LIVE_TACHI=1`) |
| Web unit | `pnpm --filter @soft-landing/web test` | 172 passed |
| Web layout | `cd apps/web && pnpm exec playwright test` | 20 passed: `/`, `/replay`, `/lab/instruments`, `/lab/call`, `/agents`, `/crash`, `/tachi` at 360 and 1440 px, plus the judge and replay flows |
| Web build | `cd apps/web && pnpm exec next build` | passes, 13 routes |
| Typecheck | `pnpm -r typecheck`, `pnpm --filter @soft-landing/services typecheck:scripts` | clean |
| Local end-to-end | `pnpm e2e:local`, `pnpm e2e:local --liquidation` | both complete (below) |

### Local end-to-end (anvil, chain id 296, real drand quicknet)

- **Rescue:** the price falls from 60,000 to 49,500 (labelled crash simulation). The Watcher opens a round, three rescuers each post a tlock-sealed bid and a commitment, the Settler decrypts all three after the beacon and reveals them, the lowest fee (undercutter, 29 bps) wins, the Agent_Delegate accepts ("land it"), and the HF lands at exactly 1.200.
- **Liquidation:** a gap-down to 46,000 puts the HF below 1. Two liquidators bid sealed discounts (600 and 200 bps), the 200 bps bid wins, and the borrower gets 0.0668 tBTC of unused bonus back in the settlement transaction.

These runs are local, not testnet proof. They show that the contracts, Agent Kit tools, tlock sealing and the settler work together.

## Tasks done by this run

| Task | What |
|---|---|
| WIP commit | Committed the 25 uncommitted files from the last session first |
| 1.2 | `services/src/spike.ts` and [SPIKE.md](../SPIKE.md): hashio returns chain 296; a tlock round trip on drand quicknet works; Pyth Hermes answers HTTP 401 without a key; HCS and a broadcast deploy are blocked on keys. The hashio dry run of `Deploy.s.sol` simulates 6 contracts at about 9.2 M gas, at most 35.7 HBAR |
| 4.4, 4.5, 11.1, 11.2 | Already implemented; ticked after fixing the "stack too deep" compile error in the liquidation fuzz test and the Foundry file permissions for the deploy scripts |
| 6.12 | `packages/core/src/pool.ts`: typed viem client for chain 296, deployment-file parser, normalizers, HashScan helpers |
| 7.1 | Watcher: opens a rescue round in the 1.0 to 1.05 band or a liquidation below 1, then publishes a Mayday (HCS bus or in-memory bus) |
| 7.2, 7.5 | Settler: decrypts, drops late bids, checks payload against the commitment, reveals, finalizes, auto-settles or closes, runs the backstop; retries a drand 5xx instead of rejecting the bid. Integration test replays recorded mirror-node messages with a fixture drand beacon |
| 7.3 | Agent Kit V4 `BaseTool`s (approve repay, seal-and-post, commit) packaged as a kit plugin; bidder agent |
| 7.4 | `pnpm services`: one process, config with a full missing-secret report |
| 7.6 | `scripts/e2e-rescue.ts` (`pnpm e2e` for testnet, `pnpm e2e:local`) |
| 11.3 | Liquidator agents and the settler's liquidation and backstop path |
| 11.4 | Cockpit "Refunded" counter with the HashScan link, and the voice agent states the Borrower_Refund once (exact tBTC, dollar value labelled estimate) |
| 12.6 (code) | Services run only the agents the ENS fleet lists, using the strategy from ENS; the cockpit bid feed shows ENS names and the voice agent says the subname. Live check blocked on Sepolia names |
| 17.1 (draft) | [SPONSOR_CHECKLIST.md](SPONSOR_CHECKLIST.md): every requirement mapped to code; every live proof marked `blocked` |

### Merge and integration fixes

- `kiro/ui`, `kiro/ext`, `kiro/agents` merged; conflicts in `.env.example`, `NEEDS_ASH.md`, `tasks.md`, package files and the lockfile resolved by union, duplicate env keys removed.
- `pnpm services` now runs the agents branch's full rescuer round on each Mayday: x402 data purchase, Claude fee decision clamped to Fee_Bounds, inference payment, tlock-sealed Decision_Record, then the sealed bid through the Agent Kit tools. It also starts the x402 data desk and posts each winning agent's revenue (`rescue_fee`, `liquidation_discount`) to the Agent_Ledger, with the borrower as payer so judge loans count as builder-funded.
- One agent scheme: `agents:setup` writes `deployments/agents-testnet.json` and `.env.agents`; the earlier `RESCUER_n_*` env variables and the duplicate bootstrap script were removed. Strategies: rescuers `undercutter`, `patient`, `volatility-hunter`; liquidators `deep-discount`, `quick-close`.
- Agent_Ledger schema: the core validator accepts `payer` and `revenueKind`, reads the quote API's `flag` as an alias, and rejects a contradiction. The quote API now writes `revenueKind` through the shared encoder.
- Own-wallet crash goes through `/api/judge` with `mode: "own-wallet"` (the panel pointed at a route that did not exist).
- Header navigation: Cockpit, Agents, Dec 3 crash, Replay, Tachi vault; checked at 360 and 1440 px.
- The agents' LLM client used the retired `claude-3-5-haiku-latest`. It now matches `/api/llm`: `claude-haiku-5-5`, `output_config.effort: "low"`, room in `max_tokens` for adaptive thinking, and Haiku 5.5 base prices ($0.10 and $0.50 per million tokens, from the Anthropic models overview) with env overrides.
- Core: duplicate `HEDERA_TESTNET_CHAIN_ID` export fixed.

## Open tasks and why

| Task | Blocked on |
|---|---|
| 2.3 PythAdapter | Not built, by the task's own condition: Pyth Hermes needs an API key (HTTP 401). SimulatedFeed is used and labelled everywhere |
| 5, 8 checkpoints | `EVM_PRIVATE_KEY`, operator and agent keys for the hashio broadcast and the testnet e2e |
| 12.2, 12.4 ledger, x402 | Funded agent accounts (`agents:setup` needs the operator key) |
| 12.5, 12.6 ENS | `SEPOLIA_PRIVATE_KEY` and a hand-registered `ENS_ROOT` |
| 13.1 README | The demo video link |
| 13.4 STARTUP.md | The founder story (Ash writes it) and the startup-track rules from the ETHGlobal dashboard |
| 13.6, 13.7, 13.8 README | Topic ids, contract addresses, account list, live URL, fleet names: deploy outputs |
| 15.1, 15.2 identity, Decision_Topic | `EVM_PRIVATE_KEY` for the ERC-8004 registry; operator key for the topics |
| 16.3 Tachi deploy | Two funded Tachi Signet keys |
| 17.1 checklist | Re-check against the live deployment and replace each `blocked` with a link |
| 18 final checkpoint | All of the above |
| 19 real phone call | In progress on `kiro/ui` at the time of writing; see the merge note at the end |

## How to run everything

```bash
pnpm install
pnpm -r build                                  # core first; services and web import it
cd contracts && forge test && cd ..            # 228 tests
pnpm test                                      # core, services, web unit tests
pnpm e2e:local                                 # rescue on local anvil (chain 296) + real drand, no secrets
pnpm e2e:local --liquidation                   # liquidation fallback with the Borrower_Refund
pnpm web                                       # cockpit on http://localhost:3000
```

After the secrets are in `.env` (testnet only):

```bash
# 1. Contracts on Hedera testnet (writes deployments/testnet.json)
cd contracts && forge script script/Deploy.s.sol:Deploy --rpc-url https://testnet.hashio.io/api --broadcast && cd ..
# 2. Topics and five agent accounts (writes deployments/agents-testnet.json, .env.agents)
pnpm --filter @soft-landing/services agents:setup
# 3. Identity registry, then register the agents
cd contracts && forge script script/DeployIdentity.s.sol --rpc-url https://testnet.hashio.io/api --broadcast && cd ..
pnpm --filter @soft-landing/services identity:register
# 4. ENS fleet on Sepolia (after registering ENS_ROOT by hand)
pnpm --filter @soft-landing/services ens:fleet
# 5. Everything live
pnpm services                                  # watcher, settler, 5 agents, x402 data desk, ledger
pnpm quote-api                                 # Rescue_Quote_API for other teams' agents
pnpm e2e                                       # one real rescue on testnet, prints HashScan links
pnpm --filter @soft-landing/services tachi     # RescueVault on Tachi Signet, one allowed + one rejected action
```

`agents:setup` also creates the Bid_Topic and records it in `deployments/agents-testnet.json`; `pnpm services` reads it from there unless `BID_TOPIC_ID` is set.

## What Ash must do before the demo

In this order; each step unblocks the next.

1. **Hedera Portal testnet account** (100 free HBAR a day): put `OPERATOR_ID`, `OPERATOR_KEY` and an ECDSA `EVM_PRIVATE_KEY` in `.env`. Re-run `pnpm --filter @soft-landing/services spike` and paste its HashScan links into SPIKE.md.
2. **Deploy** with step 1 above (about 36 HBAR at most), then `agents:setup` (25 HBAR to the agents). That needs two faucet days, or run `agents:setup` with `AGENT_START_HBAR=3`.
3. Set `HBAR_USD_MICROS` (current HBAR price in micro-USD, labelled an estimate), and `ANTHROPIC_API_KEY`.
4. **Run `pnpm e2e` once** (set `E2E_BORROWER_KEY` and `E2E_DELEGATE_KEY`, two ECDSA testnet keys with about 5 HBAR each for gas) and keep the HashScan links: they are the first real proof for the README and the video.
5. **Sepolia**: a wallet with faucet ETH, register `ENS_ROOT` by hand, set `SEPOLIA_PRIVATE_KEY`, run `ens:fleet`.
6. **Tachi Signet**: two keys with signet sats, run the `tachi` script.
7. **Vercel** for `apps/web` with the `NEXT_PUBLIC_*` values from the deployment files, and an always-on free host for `pnpm services` and `pnpm quote-api`.
8. Replace every **pending** in the README and every `blocked` in [SPONSOR_CHECKLIST.md](SPONSOR_CHECKLIST.md) with a real link, or remove the line.
9. **Record the video** in your own voice from [DEMO_SCRIPT.md](DEMO_SCRIPT.md). Note the timing: the bids decrypt at 30 s, but `accept` is only possible after the 60 s Reveal_Window, so "land it" comes about 90 s after the Mayday. Cut across the wait, or shorten `REVEAL_WINDOW` in `LendingPool.sol` before deploying if you want the whole hero in one take (the tests assume 60 s).
10. Write the founder story in STARTUP.md, paste the startup-track rules, and get one outside account to buy a Rescue_Quote so External_Revenue is not zero.

Full detail for every secret: [NEEDS_ASH.md](NEEDS_ASH.md). Remaining integration notes: [NEEDS_MERGE.md](NEEDS_MERGE.md).

## Notes

- An earlier part of this session waited about 40 minutes in a loop for the parallel runs to finish. It was not an e2e hang; no anvil or node process from this run was left running. Every long command since then ran with a timeout of at most 5 minutes.
- Temporary files from this run were removed. `scripts/_union.ps1` and `scripts/_tickmerge.ps1` are small merge helpers used during this run; they are deleted at the end.
