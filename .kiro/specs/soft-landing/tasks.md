# Implementation Plan: Soft Landing

## Overview

Build order follows deadline risk: spike the sponsor tech first, then contracts (P0 rescue), shared TypeScript core, services and agents, the cockpit and phone-call hero, then P1 liquidation, P2/P3 extras, and docs. Contracts are Solidity + Foundry on Hedera testnet (hashio, chain 296). Off-chain code is TypeScript in a pnpm monorepo. Commit after every sub-task.

## Tasks

- [ ] 1. Spike and scaffold
  - [x] 1.1 Scaffold the pnpm monorepo
    - `pnpm-workspace.yaml` with `contracts/`, `packages/core`, `services/`, `apps/web`; `git init`
    - `.gitignore` covering `.env`, `node_modules`, `out`, `cache`, `broadcast`, `.next`
    - `.env.example` with `OPERATOR_ID`, `OPERATOR_KEY`, `EVM_PRIVATE_KEY`, `HEDERA_RPC_URL=https://testnet.hashio.io/api`, `BID_TOPIC_ID`, `LEDGER_TOPIC_ID`
    - _Requirements: 1.6, 21.3, 22.4_
  - [ ] 1.2 Write and run the spike script, record results in `SPIKE.md`
    - Create an HCS topic, post one message with `@hiero-ledger/sdk`, read it back from the mirror node
    - One tlock-js encrypt/decrypt round-trip on drand quicknet
    - Deploy a hello contract via hashio (chain 296) with Foundry
    - Check Pyth reachability on Hedera testnet (and whether Hermes needs a key)
    - Record real tx ids and HashScan links. If credentials are missing, write "blocked: missing X" and report it. Never fake a result
    - _Requirements: 2.1, 2.3, 6.5, 6.6, 1.6_

- [ ] 2. Tokens and price feed contracts
  - [x] 2.1 Implement `TestToken.sol` (tBTC, tUSD; ERC-20, 18 decimals, owner mint) and `IPriceFeed.sol`
    - _Requirements: 1.1_
  - [ ] 2.2 Implement `SimulatedFeed.sol`
    - Owner-only `setPrice`; `startCrash(startPrice, targetPrice, duration)` interpolates linearly by `block.timestamp`, then holds the target
    - `isSimulated()` and `crashActive()` views for UI labels; events for updates and crash start
    - _Requirements: 2.3, 2.4, 2.6_
  - [ ] 2.3 Implement `PythAdapter.sol` only if `SPIKE.md` shows Pyth reachable for free
    - Revert price-dependent reads when the price is older than 60 s
    - _Requirements: 2.1, 2.2_
  - [ ]* 2.4 Unit tests for `SimulatedFeed`: owner-only updates, interpolation endpoints and midpoint, hold after duration
    - _Requirements: 2.4, 2.6_

- [ ] 3. LendingPool contract
  - [ ] 3.1 Implement `lib/HFMath.sol` (WAD fixed point, bps)
    - `HF = C·p·LT / D`
    - Rescue repay `r = (T·D − C·p·LT) / (T − (1+f)·LT)`, rounded up
    - Collateral out `= r·(1+f) / p`, rounded down
    - _Requirements: 1.5, 8.5_
  - [ ] 3.2 Implement loans in `LendingPool.sol`
    - Open (deposit + borrow + mandate), repay, withdraw; minimum opening HF 1.20; revert with descriptive errors
    - `block.chainid == 296` check on writes (tests use `vm.chainId(296)`)
    - Constructor check `LT × (1 + Max_Bonus) < 1`; LT 0.80, Max_Bonus 1000 bps
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6_
  - [ ] 3.3 Implement the Rescue_Mandate
    - Store all mandate fields on open; reject Target_HF ≤ 1.05 and Max_Rescue_Fee ≥ Max_Bonus
    - Borrower-only `updateMandate`; Top_Up_Reserve deposit and delegate `topUp` within per-command limit and remaining reserve, revert otherwise
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 11.9_
  - [ ] 3.4 Implement rescue rounds, commit and reveal
    - `openRescueRound` when 1 ≤ HF < 1.05, one open round per loan; record roundId, endTime (now + 30 s), drand round `= ceil((end − 1692803367) / 3) + 1`, and a snapshot of Max_Rescue_Fee and Target_HF
    - `commit(roundId, hash)` before end, max 16 bids, record bidder, hash, timestamp, order
    - Permissionless `reveal(roundId, bidder, bps, salt)` during the 60 s Reveal_Window; check `keccak256(abi.encode(roundId, bidder, bps, salt))`; unrevealed bids excluded and recorded
    - _Requirements: 3.6, 4.1, 4.2, 4.3, 4.4, 7.1, 7.2, 7.3, 7.4, 7.5, 7.8_
  - [ ] 3.5 Implement winner selection and settlement
    - `finalize` after reveal end: lowest fee ≤ snapshot max, ties to earliest commitment
    - `accept` by Borrower or Agent_Delegate within the 30 s Consent_Window; auto-accept by anyone after it when allowed and HF ≤ Auto_Accept_HF
    - Settlement pulls `r` tUSD from the winner, sends collateral out, reverts if HF after < Target_HF; on failed transfer, advance to the next-lowest valid bid; close with no settlement otherwise
    - Emit `RescueSettled(roundId, winner, fee, repay, collateralOut)`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.9, 8.10, 8.11, 8.12_

- [ ] 4. Foundry tests and deploy script
  - [ ] 4.1 Fuzz tests for settlement invariants (fee ≤ max, HF after ≥ target, collateral removed == collateral received)
    - _Requirements: 8.6, 8.7, 8.8_
  - [ ] 4.2 Fuzz test commit-reveal: same payload accepted, any changed field rejected
    - _Requirements: 7.4, 7.5, 7.6_
  - [ ] 4.3 Tests for winner selection: minimum fee wins, earliest commitment wins ties, unrevealed and over-max bids excluded
    - _Requirements: 8.1, 8.2, 7.8_
  - [ ]* 4.4 Unit tests for reverts: borrow below min HF, bad mandate, non-borrower update, open round outside band, duplicate round, late commit
    - _Requirements: 1.2, 1.4, 3.2, 3.3, 3.5, 4.2, 4.3, 7.2_
  - [ ] 4.5 Write `script/Deploy.s.sol` for hashio (chain 296): tokens, feed, pool; write addresses to `deployments/testnet.json`
    - _Requirements: 1.6_

- [ ] 5. Checkpoint: contracts
  - `forge test` passes and the deploy script runs against hashio. Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Shared TypeScript core (`packages/core`)
  - [ ] 6.1 `bidCodec.ts`: Bid_Payload `0x01 || kind || abi.encode(roundId, bidder, bps, salt)` (130 bytes); decoder returns descriptive errors; `commitment()` matches Solidity keccak
    - _Requirements: 6.1, 6.2, 6.4, 7.4_
  - [ ] 6.2 fast-check test: codec round-trip and rejection of malformed bytes
    - _Requirements: 6.3, 6.4_
  - [ ] 6.3 `seal.ts`: tlock-js quicknet seal/unseal, `roundForTime`, typed "drand round not yet published" error
    - _Requirements: 6.5, 6.6, 6.7_
  - [ ]* 6.4 Test seal round-trip and too-early error
    - _Requirements: 6.6, 6.7_
  - [ ] 6.5 `hfMath.ts` (bigint WAD) mirroring `HFMath.sol`, plus Savings estimates and the price drop to HF 1
    - _Requirements: 8.5, 10.2, 10.3_
  - [ ]* 6.6 Parity tests against vectors from the Solidity tests
    - _Requirements: 8.5_
  - [ ] 6.7 `intent.ts`: Intent_Parser and Intent_Printer for ask_risk, ask_do_nothing, ask_bids, add_collateral, land_it, confirm, cancel, unknown
    - _Requirements: 11.1, 11.2, 11.4, 11.10_
  - [ ] 6.8 fast-check test: print-then-parse round-trip; missing or non-numeric amount gives unknown
    - _Requirements: 11.3, 11.4_
  - [ ] 6.9 `mandateGuard.ts`: check a confirmed Fund_Moving_Intent against the on-chain mandate (per-command limit, remaining reserve, delegate, round state)
    - _Requirements: 11.7, 11.8_
  - [ ] 6.10 fast-check test: mandateGuard blocks every amount over either limit and allows every amount within both
    - _Requirements: 11.8_
  - [ ] 6.11 `hcs.ts`: HCS submit via `@hiero-ledger/sdk`, mirror-node poller (~1 s), chunk reassembly, mark bids with consensus timestamp after endTime invalid
    - _Requirements: 4.6, 6.8, 12.3_
  - [ ] 6.12 `pool.ts`: viem client for chain 296, ABI from forge `out/`, typed read/write helpers, addresses from `deployments/testnet.json`
    - _Requirements: 1.6, 1.5_

- [ ] 7. Services and rescuer agents (`services/`)
  - [ ] 7.1 `watcher.ts`: poll loans, open a round within 10 s of HF < 1.05, publish Mayday {roundId, loanId, endTime, drandRound} to Bid_Topic
    - _Requirements: 4.5, 4.6_
  - [ ] 7.2 `settler.ts`: after end, fetch the beacon, decrypt Bid_Topic bids, drop late bids, reveal each, finalize, run auto-accept when allowed
    - _Requirements: 6.8, 7.7, 8.4, 8.11_
  - [ ] 7.3 Agent Kit V4 tools (`BaseTool`) for seal-and-post, commit, approve; three rescuers with distinct accounts and documented strategies (for example undercutter, fixed margin, volatility-priced)
    - Approve tUSD for the repay needed to reach Target_HF; post one Sealed_Bid and one commitment before end
    - _Requirements: 5.1, 5.2, 5.3, 5.4_
  - [ ] 7.4 `services/index.ts`: one process (`pnpm services`) wiring watcher, settler, and agents
    - _Requirements: 5.1_
  - [ ]* 7.5 Integration test for the settler with a fixture drand client and recorded HCS messages
    - _Requirements: 7.7, 6.8_
  - [ ] 7.6 `scripts/e2e-rescue.ts`: open a loan, start a crash, wait for settlement, print HashScan links
    - _Requirements: 4.5, 8.3, 8.12_

- [ ] 8. Checkpoint: end-to-end rescue on testnet
  - `scripts/e2e-rescue.ts` completes a real rescue on Hedera testnet. Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Cockpit UI (`apps/web`)
  - [ ] 9.1 Next.js App Router scaffold: Fontshare Clash Display + Satoshi, design tokens, layout, persistent "Testnet: no real funds" indicator, wrong-network write block
    - _Requirements: 14.1, 14.4, 21.2, 21.3_
  - [ ] 9.2 Data hooks: viem pool polling (≤ 2 s) and mirror-node bid stream
    - _Requirements: 12.2, 12.3, 10.6_
  - [ ] 9.3 Altimeter: HF as altitude, bands at 1.05 and 1.0, transform/opacity-only animation
    - _Requirements: 12.1, 12.2, 14.3_
  - [ ] 9.4 Bid feed: ciphertext prefix + HashScan link, countdown, Peek_Button with "Too early" message, browser decrypt at zero, invalid bids with reason, agent account links
    - _Requirements: 5.5, 12.3, 12.4, 12.5, 12.6, 12.7_
  - [ ] 9.5 Saved_Counter: roll-up from 0, settlement HashScan link, "estimate" label
    - _Requirements: 12.8, 12.9_
  - [ ] 9.6 Labels: "Simulated price" beside every simulated price and HF, "Crash simulation" during crashes
    - _Requirements: 2.5, 2.6, 21.1_
  - [ ]* 9.7 Playwright check at 360 px and 1440 px: no horizontal scroll or overlap
    - _Requirements: 14.2_

- [ ] 10. Call screen, voice agent, and judge mode
  - [ ] 10.1 Call_Screen: Mayday subscription (≤ 3 s), ringtone and vibration after a prior tap, "your agent", HF, seconds left, accept/decline, resume control
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_
  - [ ] 10.2 Voice loop: Web Speech recognition and synthesis, text input fallback, intent dispatch, live-data answers for risk, do-nothing, bids, and reveal
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.8_
  - [ ] 10.3 `/api/llm`: Groq or Gemini, server-side key, 4 s timeout, deterministic template fallback, phrasing only
    - _Requirements: 10.7, 11.10_
  - [ ] 10.4 Fund-moving flow: read-back, confirm-or-cancel, mandateGuard, delegate tx, spoken result with HashScan link, failure reason, wallet signing request when over limit
    - _Requirements: 11.5, 11.6, 11.7, 11.8, 11.11, 11.12_
  - [ ] 10.5 Judge mode: `/api/judge` creates a test loan with a session delegate, "Crash my loan (simulation)" button, 3 loans per 24 h and daily budget limit, "Recorded replay" fallback
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 21.1_
  - [ ]* 10.6 Unit tests for the voice state machine (confirm executes, anything else cancels, unknown asks to repeat)
    - _Requirements: 11.4, 11.5, 11.6_

- [ ] 11. Liquidation fallback [P1]
  - [ ] 11.1 LendingPool: `openLiquidation` when HF < 1 and no rescue pending; reuse commit/reveal; lowest discount ≤ Max_Bonus with earliest tie; settle with Borrower_Refund in the same tx; backstop at Max_Bonus with refund 0 and backstop event
    - _Requirements: 15.1, 15.3, 15.4, 15.5, 16.1, 16.2_
  - [ ] 11.2 Foundry tests: refund ≥ 0, refund formula, conservation of seized collateral
    - _Requirements: 15.6, 15.7_
  - [ ] 11.3 Services: watcher opens liquidations, settler settles them or runs the backstop, two Liquidator_Agents with distinct accounts and strategies
    - _Requirements: 15.2, 15.3, 16.1_
  - [ ] 11.4 UI and voice: Saved_Counter and Voice_Agent report the Borrower_Refund
    - _Requirements: 15.8_

- [ ] 12. Extras [P2/P3]
  - [ ]* 12.1 Crash_Replay: Dec 3 Morpho (Base) and Aave liquidation counts and totals via read-only calls, sources, estimate labels, 5+ explorer links
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5_
  - [ ]* 12.2 Agent_Ledger: each agent posts revenue, costs, and tx reference to HCS
    - _Requirements: 18.1_
  - [ ]* 12.3 Leaderboard ranked by net profit from Agent_Ledger only, with HashScan links
    - _Requirements: 18.2, 18.3_
  - [ ]* 12.4 x402 data purchases with `@x402/hedera` via Blocky402, logged to Agent_Ledger
    - _Requirements: 19.1, 19.2_
  - [ ]* 12.5 ENS names on Sepolia with ENSIP-26 (and ENSIP-25 if registered) records, shown in the UI
    - _Requirements: 20.1, 20.2, 20.3, 20.4_

- [ ] 13. Documentation
  - [ ] 13.1 README: source links for every real-world number, every simulated component, trust assumptions (commit-reveal, ERC-20 deviation), prior art (Morpho pre-liquidations, Chainlink SVR, Euler Dutch auctions), demo video link
    - _Requirements: 7.9, 21.1, 22.1, 22.2, 22.3, 22.5_
  - [ ] 13.2 `docs/AI_USE.md`: prompts used during the build, alongside the `.kiro` specs
    - _Requirements: 22.4_
  - [ ] 13.3 `docs/DEMO_SCRIPT.md`: 2 to 4 minute script for Ash's own narration, Voice_Agent voice only as a product feature
    - _Requirements: 22.5_

- [ ] 14. Final checkpoint
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Sub-tasks marked `*` are optional. Tests in 4.1 to 4.3, 6.2, 6.8, 6.10, and 11.2 are required.
- P2/P3 work (task 12) is optional and starts only after P0 and P1 are done.
- Every simulated piece is labelled in the UI and README. Spike results are never faked.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.1"] },
    { "id": 2, "tasks": ["2.2", "3.2", "6.1", "6.3", "6.5", "6.7", "6.9", "9.1"] },
    { "id": 3, "tasks": ["2.3", "2.4", "3.3", "6.2", "6.4", "6.6", "6.8", "6.10", "6.11"] },
    { "id": 4, "tasks": ["3.4"] },
    { "id": 5, "tasks": ["3.5"] },
    { "id": 6, "tasks": ["4.1", "4.2", "4.3", "4.4", "4.5", "6.12"] },
    { "id": 7, "tasks": ["7.1", "7.2", "7.3", "9.2"] },
    { "id": 8, "tasks": ["7.4", "7.5", "9.3", "9.4", "9.5", "10.3"] },
    { "id": 9, "tasks": ["7.6", "9.6", "10.1", "10.5"] },
    { "id": 10, "tasks": ["9.7", "10.2", "11.1"] },
    { "id": 11, "tasks": ["10.4", "11.2", "11.3"] },
    { "id": 12, "tasks": ["10.6", "11.4", "12.1", "12.2"] },
    { "id": 13, "tasks": ["12.3", "12.4", "12.5", "13.2"] },
    { "id": 14, "tasks": ["13.1", "13.3"] }
  ]
}
```
