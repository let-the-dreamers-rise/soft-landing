# Needs merge

## Status after the merge into main (Dec 6, 04:00 IST)

| Item | Status |
|---|---|
| 1. Foundry suite compiles | Done on main: the helper fix landed; `forge test` runs 14 suites, 228 of 228 pass (identity registry tests included). |
| 2. Landing page shows the product | Done by the UI run: `/` mounts the live cockpit and the call screen; with no deployment configured it says so and links to the labelled demo and the replay. |
| 3. Deploy | Blocked on keys (docs/NEEDS_ASH.md). `forge script Deploy` passes its simulation against hashio. |
| 4. Agents, watcher, settler | Done on main (tasks 7.x, 11.3). The settler reveals on its first tick after the beacon. `accept` is only possible after the 60 s Reveal_Window (contract rule), so "land it" comes about 90 s after the Mayday. The demo script should cut across that wait or show the reveal at zero, which happens at 30 s. |
| 5. Ledger schema | Done: `hcs.ts` accepts `payer` and `revenueKind` and reads the quote API's `flag` as an alias; the quote API now writes `revenueKind` through the shared encoder. |
| 6. Dec 3 replay | Done by the agents run (`/crash`, 4,147 Morpho liquidations, 92.08M USD). |
| 7, 8. ENS fleet, identity | Code merged and wired into `pnpm services`; live records blocked on the Sepolia key and the Hedera EVM key. |
| 9. HTS or Scheduled Transactions | Not done (optional). |
| 10. Live CI badge | Waits for a public remote (Ash pushes; this run never pushes). |

Fixes from [WINNER_BENCHMARK.md](WINNER_BENCHMARK.md) that need code owned by the other parallel runs. Each one says what to change, why it matters for judging, and how to check it. In priority order: the first five decide whether a judge sees a working product at all.

## 1. Make the full Foundry suite compile (G5)

`forge test` fails with "Stack too deep" in `contracts/test/LendingPoolLiquidation.t.sol`, function `testFuzz_LiquidationRefundAndConservation` (task 11 owns the file). CI runs the full suite, so CI is red until this lands. Move the last assertion into a helper:

```diff
         assertEq(pool.getLoan(loanId).collateral, 1e18 - seized);
         // The liquidator never takes more than Max_Bonus worth, and the refund is the unused bonus.
-        assertLe(toWinner, HFMath.collateralOut(DEBT, discount, price));
+        _assertWinnerCapped(toWinner, discount, price);
+    }
+
+    function _assertWinnerCapped(uint256 toWinner, uint16 discount, uint256 price) internal pure {
+        assertLe(toWinner, HFMath.collateralOut(DEBT, discount, price));
     }
```

**Checked on Dec 6:** with this patch, `forge test` runs 13 suites, **219 of 219 pass**. The patch was reverted here because the file belongs to task 11. Do not switch to `via_ir`: it changes bytecode and would invalidate the Tachi gas measurements.

## 2. The landing page must show the product, not placeholders (G3)

`apps/web/src/app/page.tsx` shows empty slots ("Awaiting loan", "No round open"). The finished instruments (`Altimeter`, `BidFeed`, `PeekButton`, `SavedCounter`) and the call screen run only in `/lab/*` on demo data. A judge who opens the live URL sees an empty cockpit.

- Wire the data hooks (task 9.2: viem pool polling and the mirror-node bid stream) into the home page slots.
- Mount `CallScreen` with `useMayday` on the home page (or a `/call` route), so a real Mayday rings the phone outside the lab.
- Until a loan exists, show the most recent settled round from HCS (labelled with its date) instead of empty bars, and a single primary button: "Open a test loan and crash it".
- Add a small link from the home page to `/lab/instruments`, labelled "Watch a rescue (demo data)", so the motion is one click away even before the deploy.

## 3. Deploy, and keep it running (G1, G2)

- Task 4.5 (`Deploy.s.sol` on hashio), the three HCS topics, `deployments/testnet.json`, and source verification on HashScan.
- Vercel for `apps/web`; an always-on free host for `pnpm services` and `pnpm quote-api`. Keep the agents running through judging so the HCS topics keep filling (Dossier won with thousands of attestations on HashScan).
- Then replace every **pending** in the README with the real link, or delete the row.

## 4. Agents, watcher and settler (tasks 7.x, 11.3, 15.x)

The hero needs them. One timing target for the settler: reveal and finalize within about 8 s of the drand beacon, so "land it" happens inside the first 60 s of the video ([DEMO_SCRIPT.md](DEMO_SCRIPT.md)). Reveal the bids in one batch if the contract allows it.

## 5. Agent_Ledger schema (from the earlier run report)

Quote sales post `payer` and `flag`. The strict validator in `packages/core/src/hcs.ts` accepts only the original seven keys, so readers skip these entries. Task 12.2 must add both fields. Without it, the External_Revenue proof for Most Profitable Agent does not show up.

## 6. Make the Dec 3 number replayable (G9)

Task 12.1 (Crash_Replay). TARE reached finalist twice because every number came with a command that reproduces it. Ours is an estimate built on a news article. Read the Morpho `Liquidate` events on Base for the Dec 3 window (read-only public RPC, no cost), sum repaid assets and seized collateral for the cbBTC/USDC market, and commit the script and its JSON output. Then the README can say "run `pnpm crash-replay` to get $X" instead of "our estimate".

## 7. ENS fleet and discovery (G13, tasks 12.5 to 12.7)

Without these, drop ENS from the submission: ENS judges have rejected cosmetic use and hard-coded values. With them, show the discovery live: stop one agent, remove its subname, and the watcher stops inviting it.

## 8. Agent identity (G12, task 15.1)

HCS-14 or ERC-8004 per agent. It is on Hedera's extra-points list for both agent tracks.

## 9. One deep Hedera-native service (G11, optional)

Most Hedera prize winners in the benchmark used HTS or Scheduled Transactions (cashmeifyoucan, Vouch, Carpool, Accrue). We use neither. The smallest honest step, either of:

- Issue tUSD as an HTS fungible token and use it through its EVM facade in the pool, with association handled in Judge mode onboarding (Accrue hides association behind one tap).
- Arm the backstop liquidation (Requirement 16) as a Scheduled Transaction when a liquidation auction opens, so it fires without our services.

Either raises the Integration score; neither is required by the prize text. Do it only if 1 to 8 are done.

## 10. Badges after the repo is public

The README badges are static because the repo has no remote yet. Once it is on GitHub, replace the CI badge with the live one: `https://github.com/<owner>/<repo>/actions/workflows/ci.yml/badge.svg`.

## Local environment note

On this machine the workspace path is a link to `D:\Downloads\sl-ext`. `next build` run from the linked path fails inside Turbopack ("failed to write to D:\…\D:\…\.next"); run it from `D:\Downloads\sl-ext\apps\web` instead. CI is not affected.
