# Run report: UI (tasks 9 and 10, branch kiro/ui)

## Done

Every sub-task of tasks 9 and 10 is implemented, tested and ticked in `tasks.md`. Several were already ticked when this run started (9.1, 9.3 to 9.5, 10.1, 10.2, 10.4, 10.6). This run did:

| Task | What | Tests |
|---|---|---|
| 9.2 | `lib/data`: pool reader (viem, polled every 2 s), mirror-node Bid_Topic stream, Mayday source for the call screen. Bids are checked in the browser: tlock decrypt at zero, payload decode, round, bidder, late post and on-chain commitment, with the reason shown for invalid bids. | `poolReader.test.ts`, `bidStream.test.ts` (real tlock with the recorded quicknet beacon, offline) |
| 9.6 | "Simulated price" beside every SimulatedFeed price and HF (cockpit market strip, altimeter, call screen, replay). "Crash simulation" while `crashActive()` is true (cockpit, judge panel, call screen). | `labels.test.tsx` (server-rendered markup) |
| 9.7 | Playwright at 360 px and 1440 px on `/`, `/replay`, `/lab/instruments` and `/lab/call`, plus the judge and replay flows. It checks for horizontal scroll and overlapping text, buttons or links. All network calls are intercepted. | `e2e/layout.spec.ts`: 14 passed |
| 10.3 | `/api/llm` moved to `claude-haiku-5-5` (Haiku 3.5 is retired). Sampling parameters are gone, effort is low, a refusal falls back to the template, and each billed call reports its cost (tokens × price, in tUSD wei) to an Agent_Ledger logger. | `handler.test.ts`: 14 tests |
| 10.5 | `/api/judge` opens a project-funded test loan with a session Agent_Delegate and runs "Crash my loan (simulation)" down to HF 1.03 over 20 s. Each visitor gets 3 loans and 6 crashes per 24 h, under a daily HBAR budget. Every decline offers the "Recorded replay". The live call executor uses the delegate for `topUp` and `accept`, and the borrower's wallet for amounts over the voice limit. Settlements are found through mirror-node logs. `/replay` plays a recorded run. | `judge.test.ts`, `executor.test.ts`, `settlement.test.ts`, `recording.test.ts`, `judgeSession.test.ts`, e2e judge path |

Also done:
- The home page placeholder bid slot is replaced by the live cockpit.
- Three existing lint errors in the call components are fixed.
- The vitest `@/` alias is added.
- `next build` passes.
- Totals: vitest 16 files, all green. `tsc` and `eslint` are clean.

## Blocked, and why

- **No live testnet run.** This worktree has no `.env`, so there is no operator key, no deployed addresses and no Anthropic key. The judge chain, the delegate signer and the Claude call are covered by fakes only. Everything Ash has to set is listed in `docs/NEEDS_ASH.md`.
- **No recorded replay file yet.** It must come from a real run, so the page shows an honest "not published yet" state instead of made-up data.

## Known limits (honest)

- Judge mode uses one shared SimulatedFeed. A crash lowers the price for every loan on that market. Opening a new judge loan resets the price to 60,000 when no crash is running, which can lift another visitor's loan out of its rescue round. A feed per visitor would cost a deploy per visitor.
- The judge limits and the LLM rate limit live in memory on each server instance. A cold start or a second instance resets the counts. That is acceptable for testnet HBAR, and the counts are not durable.
- The session delegate key is kept in `sessionStorage`. It is a testnet key, and the on-chain mandate bounds what it can do (per-command top-up from the loan's own reserve, accept in the consent window).
- Agent names in the bid feed are short addresses or Hedera payer accounts until the ENS fleet (task 12) is merged.

## Files outside apps/web

`.env.example` (new keys), `pnpm-lock.yaml` (`@hiero-ledger/sdk` and `@playwright/test` added to apps/web), `.kiro/specs/soft-landing/tasks.md` (ticks), `docs/NEEDS_ASH.md`, and this report.
