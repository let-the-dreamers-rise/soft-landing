# AI use

Soft Landing was built by Ash with Kiro (Kiro IDE and Kiro CLI) as the coding agent. ETHGlobal asks teams to document AI use, so this file lists what the AI did, what Ash decided, and every prompt used to drive the build. The spec the agents worked from is in the repo and is the main record.

## What the AI did and what Ash did

| | |
|---|---|
| **Ash** | The idea, the product decisions, and the steering files (`.kiro/steering`): product, tech, build rules, winning bar, startup goals. Reviewed and accepted the spec. Records the demo video in his own voice and writes the founder story. |
| **Kiro (spec)** | Drafted `requirements.md`, `design.md` and `tasks.md` in `.kiro/specs/soft-landing` from Ash's steering, then revised them on his instructions. |
| **Kiro (build)** | Wrote the code, tests and docs, one task at a time, following `tasks.md`. Several Kiro CLI runs worked in parallel on separate git worktrees, each on its own set of tasks, and were merged afterwards. |
| **Claude Code (finishing, Dec 6)** | When Kiro hit its monthly request limit on Dec 6, Ash had Claude Code (Anthropic) finish the last steps directly: merging the `kiro/ui` and `kiro/exotel` branches into main and resolving their conflicts, fixing the live phone call's Claude replies (model check, timeouts), a rescuer top-up script, Vercel project setup, and screenshot QA. Every change is a normal commit on main. |
| **Claude at runtime** | A product feature, not a build tool: phrasing voice replies and proposing rescuer fees, clamped by deterministic limits. See "How the agents decide" in the README. |

Rules every AI run followed (from the steering and the prompts below): Hedera testnet only, spend no money, never push, label every simulated piece, never fake sponsor tech, and tick a task only when it is implemented and its tests pass.

## Where the record lives

- **Steering:** [`.kiro/steering/`](../.kiro/steering): `product.md`, `tech.md`, `rules.md`, `winning-bar.md`, `startup.md`, `run-rules.md`.
- **Spec:** [`.kiro/specs/soft-landing/`](../.kiro/specs/soft-landing): requirements, design and the task list with ticks.
- **Git history:** small commits per sub-task, so each change can be traced to the task that asked for it.
- **Run reports:** `docs/RUN_REPORT*.md`, one per CLI run: what was done, what was blocked and why.
- **Open items for Ash:** [`docs/NEEDS_ASH.md`](NEEDS_ASH.md).

## Prompts

### 1. First build session (Kiro IDE), from [`KIRO-START.md`](../KIRO-START.md)

> Build "Soft Landing" for ETHGlobal Agentic Markets by following the spec in .kiro/specs/soft-landing (requirements.md, design.md, tasks.md) and the steering files in .kiro/steering. When a loan on our Hedera-testnet lending pool becomes unsafe, run a sealed-bid auction: AI liquidator agents (Hedera Agent Kit) encrypt their discount bids with drand tlock and post them to an HCS topic, and when the round ends the bids are decrypted together. The lowest discount wins and the rest of the fixed bonus is refunded to the borrower on-chain. Start with task 1, the 2-hour spike (HCS message, one tlock encrypt and decrypt, deploy a hello contract via hashio, read one price). Show me the results before moving on. Then work through tasks.md in order with small commits, Foundry tests for every contract rule, testnet only and no paid services. Build the hero UI (bids landing as ciphertext, decrypting at zero, a refund counter rolling up) to production-grade motion quality.

### 2. Single-run continuation (Kiro CLI), from [`docs/kiro-cli-run-prompt.md`](kiro-cli-run-prompt.md)

The full text is in that file. In short: commit the open work, go through `tasks.md` in order, test and commit every sub-task, keep to testnet, record missing secrets in `NEEDS_ASH.md`, meet the UI bar, and write a run report.

### 3. Parallel finishing runs (Kiro CLI, four worktrees)

Each run got the same rules and a different task set. This is the prompt for the `kiro/ext` worktree (tasks 13, 14 and 16):

> You are one of four parallel Kiro runs finishing Soft Landing. Spec: .kiro/specs/soft-landing (requirements.md, design.md, tasks.md) and .kiro/steering. In THIS worktree (branch kiro/ext) do ONLY tasks 13, 14 and 16 (documentation, external counterparties and x402 quote API, Tachi guarded rescue vault), mostly in docs, README, services/quote API, the Tachi vault. Other runs are doing the other tasks at the same time in other worktrees; do not do their tasks, and avoid editing files outside your area unless your task truly needs it (keep those edits small to ease merging). Rules: finish fast but skip NOTHING: every sub-task is required, including optional (*) test tasks. For each sub-task: implement, run its tests, fix, tick it in tasks.md, small git commit. Hedera testnet only, never spend money, never use mainnet, never git push, never delete files outside this folder. If a secret is missing (.env Hedera operator key, ANTHROPIC_API_KEY, Sepolia key), read it from env, add to .env.example, write a fixture/mock test, note it in docs/NEEDS_ASH.md, continue. Meet the UI bar in winning-bar.md where you touch UI. When done, write docs/RUN_REPORT_ext.md: done, blocked and why.

When the run was interrupted, it was resumed with:

> Continue exactly where you stopped, with the same task scope and rules as your first message (skip nothing, small commits, testnet only, no push, no spending). Check git status first and finish any half-done edit.

**TODO (Ash):** add the prompts for the other three parallel runs here when their branches are merged, and any spec-editing prompts you gave in the IDE.

### 4. Winner benchmark run (Kiro CLI, `kiro/ext`, Dec 6)

The prompt is committed verbatim at [`docs/winner-benchmark-prompt.md`](winner-benchmark-prompt.md). In short: benchmark Soft Landing against at least 10 past winners from the research in `docs/research/` and their live showcase pages, score it honestly, fix every gap this worktree can (README, demo script, pitch, repo hygiene, small UI polish), list the rest in `NEEDS_MERGE.md`, and re-score. Output: [`WINNER_BENCHMARK.md`](WINNER_BENCHMARK.md), [`PITCH.md`](PITCH.md), [`NEEDS_MERGE.md`](NEEDS_MERGE.md), the rewritten [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md), `LICENSE`, `CONTRIBUTING.md`, the CI workflow, and the web app's OG card, icons, manifest and 404 page.

## Checking the AI's work

- Contracts: Foundry unit, fuzz and invariant tests (`cd contracts && forge test`).
- TypeScript: vitest with fast-check properties (`pnpm test`), including the codec round trips, the Fee_Bounds invariant, the External_Revenue rule and the 409-before-payment rule of the quote API.
- Live, read-only checks against real testnets: `LIVE_X402=1` (Blocky402) and `LIVE_TACHI=1` (Tachi Signet gas simulation).
- UI: screenshots at 360 px and 1440 px for every page an AI run touched.
