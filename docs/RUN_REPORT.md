# Run report (main)

Branch `main`, Dec 6, 2026. Not pushed. Hedera testnet and Sepolia only; no mainnet, no money. What Ash still has to do is one list in [NEEDS_ASH.md](NEEDS_ASH.md).

## Status

- **Live on Hedera testnet and Sepolia.** Market v2, identity registry, four HCS topics, five agents with their own accounts, the ENS fleet under `softlanding.eth`. Every contract is Sourcify-verified (exact match). Live rescue and liquidation ran end to end; the Fleet_Manager pruned and replaced three rescuers on Sepolia, and the next rescue was won by an ENS-discovered replacement. Links: README "Deployed addresses" and [docs/live](live).
- **Tasks:** 102 checkboxes ticked, 10 open. Each open one is listed below with its reason.
- **Sponsors:** Hedera and ENS are submitted; Tachi is not ([SPONSOR_FIT.md](SPONSOR_FIT.md)). Checklist with a link per line: [SPONSOR_CHECKLIST.md](SPONSOR_CHECKLIST.md).

## Tests (every command run with a 5-minute limit)

| Suite | Result |
|---|---|
| `cd contracts && forge test` | 232 passed, 14 suites |
| `packages/core` vitest | 202 passed, 1 skipped (live drand) |
| `services` vitest | 219 passed, 2 skipped (opt-in live Blocky402 and Tachi checks) |
| `apps/web` vitest | 196 passed |
| `apps/web` `next build` | passes |
| Typecheck (core, services, services scripts, web) | clean |

## Live deployment

| Item | Id |
|---|---|
| LendingPool (v2) | [0xEE29…4acDe](https://hashscan.io/testnet/contract/0xEE297b8747239fc0E9781A06156Dc7979374acDe) |
| SimulatedFeed, faucet, tBTC, tUSD | in `deployments/testnet.json` |
| AgentIdentityRegistry (ERC-8004) | [0x5C6a…bE42](https://hashscan.io/testnet/contract/0x5C6a4DB40a8E00aCb59A8e28472b4FA65462bE42), agents 1 to 8 registered |
| Bid / Decision / Ledger / Identity / Call topics | [0.0.11756567](https://hashscan.io/testnet/topic/0.0.11756567), [0.0.11756568](https://hashscan.io/testnet/topic/0.0.11756568), [0.0.11756569](https://hashscan.io/testnet/topic/0.0.11756569), [0.0.11756570](https://hashscan.io/testnet/topic/0.0.11756570), [0.0.11758039](https://hashscan.io/testnet/topic/0.0.11758039) |
| ENS fleet | [softlanding.eth](https://sepolia.app.ens.domains/softlanding.eth) |
| Live rescue (v2) | [settlement](https://hashscan.io/testnet/transaction/0x04914fbbd31c1a858614057f99611ad99d36278e51a53202356c6dfa0c6b5ed3): 82 bps, HF back to 1.20 |
| Live liquidation (v2) | [settlement](https://hashscan.io/testnet/transaction/0x14f2ef5d753f7e624cb1056b0763cc87b87141d05f600cc838c27e7a553e588c): 200 bps, 0.0668 tBTC refunded to the borrower |
| Fleet_Manager prune | [Sepolia tx](https://sepolia.etherscan.io/tx/0x8674e1facd922b4e2e59f0a5ab697095ec7ecfa508ec24fc6ae242ebd7e3f94a), [HCS fleet events](https://hashscan.io/testnet/topic/0.0.11756568/message/31) |

## What this part of the run did

Merges and integration:

- Finished the interrupted `kiro/ui` merge, merged `kiro/ui` again twice (phone call task 19, then the redesign: design system, cinematic hero, glass header, landing sections, `/judge` chooser) and `kiro/ext` (winner benchmark). Kept main's services scripts and dependencies and added the phone parts; merged DEMO_SCRIPT with the real phone call as the hero and main's rest-of-video rows.
- Moved the Borrower_Refund line (task 11.4) into the shared `@soft-landing/core/voice` modules that the browser and the phone agent both use.
- Every item in [NEEDS_MERGE.md](NEEDS_MERGE.md): Foundry suite green; live cockpit on `/`; header links; agents, data desk and phone wired into `pnpm services`; settler timing (below).

Contract and service changes, most found by the live runs:

- **Reveal_Window early close.** Once bidding has ended and every committed bid is revealed, the window ends and consent opens. "Land it" is possible about 10 s after the round end instead of 60 s. A round with an unrevealed bid keeps the full window. New tests for both cases.
- **SimulatedFeed underflow.** hashio simulates calls on a block timestamped before the crash transaction; `latestPrice` underflowed and the watcher's `healthFactor` read reverted. Fixed, tested, market redeployed as v2.
- **Settler margin.** The settler acts 3 s past each on-chain deadline and retries a reverted reveal (the first live reveal and finalize reverted on the exact second).
- **Bidding deadline.** In the second live run the paid data purchase took about 30 s and every commit missed the round. Paid volatility is now bought ahead of rounds and reused for 10 minutes, a round waits at most 8 s for it, and the bid goes as soon as the fee is chosen while the sealed Decision_Record posts in parallel. Late purchases are still logged as costs.
- **Revenue at the settlement price.** Rescue revenue is `repay x fee`; liquidation revenue uses the price implied by the seized amount, so later price moves do not change booked revenue. `ledger:sync` posts settlements made while `pnpm services` was not running.
- **Pruning could never fire.** Decision_Records carry the agent's EVM address and ledger entries its Hedera account; the Fleet_Manager matched only one. Fixed with a regression test, then pruning ran live.
- **Project_Account list re-read.** HCS is append-only, so the leaderboard and pruning re-classify revenue from any payer now on the Project_Account list as builder-funded. The e2e borrower's fees therefore never count as External_Revenue.
- **ENS as the live source of truth.** `pnpm services` and `pnpm e2e` run only the ENS-listed agents; `pnpm services` re-reads the fleet every minute and starts or stops bidders (`fleetSync.ts`). The phone agent names rescuers from ENS. Empty env values are treated as unset across the setup scripts.
- `PoolClient.roundPhase` had been renamed by an earlier search-and-replace; fixed with an ABI-name test.
- New scripts: `evm:account` (funded ECDSA account, key written to `.env` only), `ledger:sync`.

Docs: README (every pending link filled, Tachi marked not submitted, honest limits updated), [SPONSOR_FIT.md](SPONSOR_FIT.md), [SPONSOR_CHECKLIST.md](SPONSOR_CHECKLIST.md), [NEEDS_ASH.md](NEEDS_ASH.md), AGENTS.md verify command, run logs in [docs/live](live).

## Open tasks

| Task | Why open |
|---|---|
| 2.3 PythAdapter (and parent 2) | Not built by the task's own condition: Pyth Hermes needs an API key |
| 13.1 README | Needs the demo video link |
| 13.4 STARTUP.md (and parent 13) | Founder story and startup-track rules from Ash |
| 16.3 Tachi deploy (and parent 16) | Not submitted ([SPONSOR_FIT.md](SPONSOR_FIT.md#tachi-drop)); also needs funded signet keys |
| 17.1 checklist (and parent 17) | Written against the live deployment; three lines stay blocked (video, Vercel URL, an outside payer) |
| 18 final checkpoint | Closes when the above are done |

## Known limits

- External_Revenue is 0 until an outside account pays.
- No Anthropic key yet: live decisions are deterministic.
- The cockpit is not hosted; `pnpm web` reads the live pool locally.
- The phone call needs Ash's Twilio trial and a tunnel.
- The SimulatedFeed is shared, so a crash affects every open test loan.

## How to run

```bash
pnpm install && pnpm -r build
cd contracts && forge test && cd ..
pnpm test
pnpm services          # live: watcher, settler, ENS fleet, x402 data desk, ledger (phone if Twilio is set)
pnpm e2e               # one live rescue; add --liquidation for the refund path
pnpm web               # cockpit on localhost:3000 against the live pool
pnpm --filter @soft-landing/services fleet:cycle -- --dry-run   # who would be pruned now
```
