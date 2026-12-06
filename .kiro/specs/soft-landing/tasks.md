> PARALLEL RULE: tasks 9, 10, 12, 13, 14, 15 and 16 are being done by other Kiro runs in separate worktrees. In this folder do ONLY tasks 1-8 and 11, then stop and write docs/RUN_REPORT.md.

> RUN RULE (Ash, Dec 6): finish fast but skip NOTHING. Every task is required, including the optional (*) test tasks. Do not mark a task done unless it is implemented and its tests pass.

# Implementation Plan: Soft Landing

## Overview

Build order follows deadline risk: spike the sponsor tech first, then contracts (P0 rescue), shared TypeScript core, services and agents, the cockpit and phone-call hero, then the P1 sponsor-track work (liquidation, agent economy, ENS fleet, external counterparties, agent identity and decision audit, Tachi vault), the P2 crash replay, docs, and a sponsor-qualification check. Sponsors: Hedera, ENS, Tachi. Contracts are Solidity + Foundry on Hedera testnet (hashio, chain 296). Off-chain code is TypeScript in a pnpm monorepo. Commit after every sub-task.

## Tasks

- [x] 1. Spike and scaffold
  - [x] 1.1 Scaffold the pnpm monorepo
    - `pnpm-workspace.yaml` with `contracts/`, `packages/core`, `services/`, `apps/web`; `git init`
    - `.gitignore` covering `.env`, `node_modules`, `out`, `cache`, `broadcast`, `.next`
    - `.env.example` with `OPERATOR_ID`, `OPERATOR_KEY`, `EVM_PRIVATE_KEY`, `HEDERA_RPC_URL=https://testnet.hashio.io/api`, `BID_TOPIC_ID`, `LEDGER_TOPIC_ID`
    - _Requirements: 1.6, 21.3, 22.4_
  - [x] 1.2 Write and run the spike script, record results in `SPIKE.md`
    - Create an HCS topic, post one message with `@hiero-ledger/sdk`, read it back from the mirror node
    - One tlock-js encrypt/decrypt round-trip on drand quicknet
    - Deploy a hello contract via hashio (chain 296) with Foundry
    - Check Pyth reachability on Hedera testnet (and whether Hermes needs a key)
    - Record real tx ids and HashScan links. If credentials are missing, write "blocked: missing X" and report it. Never fake a result
    - _Requirements: 2.1, 2.3, 6.5, 6.6, 1.6_

- [ ] 2. Tokens and price feed contracts
  - [x] 2.1 Implement `TestToken.sol` (tBTC, tUSD; ERC-20, 18 decimals, owner mint) and `IPriceFeed.sol`
    - _Requirements: 1.1_
  - [x] 2.2 Implement `SimulatedFeed.sol`
    - Owner-only `setPrice`; `startCrash(startPrice, targetPrice, duration)` interpolates linearly by `block.timestamp`, then holds the target
    - `isSimulated()` and `crashActive()` views for UI labels; events for updates and crash start
    - _Requirements: 2.3, 2.4, 2.6_
  - [ ] 2.3 Implement `PythAdapter.sol` only if `SPIKE.md` shows Pyth reachable for free
    - Not built, by this task's own condition: SPIKE.md shows Pyth Hermes answers HTTP 401 without an API key. SimulatedFeed is used and labelled.
    - Revert price-dependent reads when the price is older than 60 s
    - _Requirements: 2.1, 2.2_
  - [x]* 2.4 Unit tests for `SimulatedFeed`: owner-only updates, interpolation endpoints and midpoint, hold after duration
    - _Requirements: 2.4, 2.6_

- [x] 3. LendingPool contract
  - [x] 3.1 Implement `lib/HFMath.sol` (WAD fixed point, bps)
    - `HF = C├é┬╖p├é┬╖LT / D`
    - Rescue repay `r = (T├é┬╖D ├ó╦åΓÇÖ C├é┬╖p├é┬╖LT) / (T ├ó╦åΓÇÖ (1+f)├é┬╖LT)`, rounded up
    - Collateral out `= r├é┬╖(1+f) / p`, rounded down
    - _Requirements: 1.5, 8.5_
  - [x] 3.2 Implement loans in `LendingPool.sol`
    - Open (deposit + borrow + mandate), repay, withdraw; minimum opening HF 1.20; revert with descriptive errors
    - `block.chainid == 296` check on writes (tests use `vm.chainId(296)`)
    - Constructor check `LT ├âΓÇö (1 + Max_Bonus) < 1`; LT 0.80, Max_Bonus 1000 bps
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6_
  - [x] 3.3 Implement the Rescue_Mandate
    - Store all mandate fields on open; reject Target_HF ├óΓÇ░┬ñ 1.05 and Max_Rescue_Fee ├óΓÇ░┬Ñ Max_Bonus
    - Borrower-only `updateMandate`; Top_Up_Reserve deposit and delegate `topUp` within per-command limit and remaining reserve, revert otherwise
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 11.9_
  - [x] 3.4 Implement rescue rounds, commit and reveal
    - `openRescueRound` when 1 ├óΓÇ░┬ñ HF < 1.05, one open round per loan; record roundId, endTime (now + 30 s), drand round `= ceil((end ├ó╦åΓÇÖ 1692803367) / 3) + 1`, and a snapshot of Max_Rescue_Fee and Target_HF
    - `commit(roundId, hash)` before end, max 16 bids, record bidder, hash, timestamp, order
    - Permissionless `reveal(roundId, bidder, bps, salt)` during the 60 s Reveal_Window; check `keccak256(abi.encode(roundId, bidder, bps, salt))`; unrevealed bids excluded and recorded
    - _Requirements: 3.6, 4.1, 4.2, 4.3, 4.4, 7.1, 7.2, 7.3, 7.4, 7.5, 7.8_
  - [x] 3.5 Implement winner selection and settlement
    - `finalize` after reveal end: lowest fee ├óΓÇ░┬ñ snapshot max, ties to earliest commitment
    - `accept` by Borrower or Agent_Delegate within the 30 s Consent_Window; auto-accept by anyone after it when allowed and HF ├óΓÇ░┬ñ Auto_Accept_HF
    - Settlement pulls `r` tUSD from the winner, sends collateral out, reverts if HF after < Target_HF; on failed transfer, advance to the next-lowest valid bid; close with no settlement otherwise
    - Emit `RescueSettled(roundId, winner, fee, repay, collateralOut)`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.9, 8.10, 8.11, 8.12_

- [x] 4. Foundry tests and deploy script
  - [x] 4.1 Fuzz tests for settlement invariants (fee ├óΓÇ░┬ñ max, HF after ├óΓÇ░┬Ñ target, collateral removed == collateral received)
    - _Requirements: 8.6, 8.7, 8.8_
  - [x] 4.2 Fuzz test commit-reveal: same payload accepted, any changed field rejected
    - _Requirements: 7.4, 7.5, 7.6_
  - [x] 4.3 Tests for winner selection: minimum fee wins, earliest commitment wins ties, unrevealed and over-max bids excluded
    - _Requirements: 8.1, 8.2, 7.8_
  - [x]* 4.4 Unit tests for reverts: borrow below min HF, bad mandate, non-borrower update, open round outside band, duplicate round, late commit
    - _Requirements: 1.2, 1.4, 3.2, 3.3, 3.5, 4.2, 4.3, 7.2_
  - [x] 4.5 Write `script/Deploy.s.sol` for hashio (chain 296): tokens, feed, pool; write addresses to `deployments/testnet.json`
    - _Requirements: 1.6_

- [x] 5. Checkpoint: contracts
  - Done Dec 6: `forge test` passes (232 tests); market deployed on hashio and Sourcify-verified (exact match), addresses in `deployments/testnet.json`.
  - `forge test` passes and the deploy script runs against hashio. Ensure all tests pass, ask the user if questions arise.

- [x] 6. Shared TypeScript core (`packages/core`)
  - [x] 6.1 `bidCodec.ts`: Bid_Payload `0x01 || kind || abi.encode(roundId, bidder, bps, salt)` (130 bytes); decoder returns descriptive errors; `commitment()` matches Solidity keccak
    - _Requirements: 6.1, 6.2, 6.4, 7.4_
  - [x] 6.2 fast-check test: codec round-trip and rejection of malformed bytes
    - _Requirements: 6.3, 6.4_
  - [x] 6.3 `seal.ts`: tlock-js quicknet seal/unseal, `roundForTime`, typed "drand round not yet published" error
    - _Requirements: 6.5, 6.6, 6.7_
  - [x]* 6.4 Test seal round-trip and too-early error
    - _Requirements: 6.6, 6.7_
  - [x] 6.5 `hfMath.ts` (bigint WAD) mirroring `HFMath.sol`, plus Savings estimates and the price drop to HF 1
    - _Requirements: 8.5, 10.2, 10.3_
  - [x]* 6.6 Parity tests against vectors from the Solidity tests
    - _Requirements: 8.5_
  - [x] 6.7 `intent.ts`: Intent_Parser and Intent_Printer for ask_risk, ask_do_nothing, ask_bids, add_collateral, land_it, confirm, cancel, unknown
    - _Requirements: 11.1, 11.2, 11.4, 11.10_
  - [x] 6.8 fast-check test: print-then-parse round-trip; missing or non-numeric amount gives unknown
    - _Requirements: 11.3, 11.4_
  - [x] 6.9 `mandateGuard.ts`: check a confirmed Fund_Moving_Intent against the on-chain mandate (per-command limit, remaining reserve, delegate, round state)
    - _Requirements: 11.7, 11.8_
  - [x] 6.10 fast-check test: mandateGuard blocks every amount over either limit and allows every amount within both
    - _Requirements: 11.8_
  - [x] 6.11 `hcs.ts`: HCS submit via `@hiero-ledger/sdk`, mirror-node poller (~1 s), chunk reassembly, mark bids with consensus timestamp after endTime invalid
    - _Requirements: 4.6, 6.8, 12.3_
  - [x] 6.12 `pool.ts`: viem client for chain 296, ABI from forge `out/`, typed read/write helpers, addresses from `deployments/testnet.json`
    - _Requirements: 1.6, 1.5_

- [x] 7. Services and rescuer agents (`services/`)
  - [x] 7.1 `watcher.ts`: poll loans, open a round within 10 s of HF < 1.05, publish Mayday {roundId, loanId, endTime, drandRound} to Bid_Topic
    - _Requirements: 4.5, 4.6_
  - [x] 7.2 `settler.ts`: after end, fetch the beacon, decrypt Bid_Topic bids, drop late bids, reveal each, finalize, run auto-accept when allowed
    - _Requirements: 6.8, 7.7, 8.4, 8.11_
  - [x] 7.3 Agent Kit V4 tools (`BaseTool`) for seal-and-post, commit, approve; three rescuers with distinct accounts and documented strategies (for example undercutter, fixed margin, volatility-priced)
    - Approve tUSD for the repay needed to reach Target_HF; post one Sealed_Bid and one commitment before end
    - _Requirements: 5.1, 5.2, 5.3, 5.4_
  - [x] 7.4 `services/index.ts`: one process (`pnpm services`) wiring watcher, settler, and agents
    - _Requirements: 5.1_
  - [x]* 7.5 Integration test for the settler with a fixture drand client and recorded HCS messages
    - _Requirements: 7.7, 6.8_
  - [x] 7.6 `scripts/e2e-rescue.ts`: open a loan, start a crash, wait for settlement, print HashScan links
    - _Requirements: 4.5, 8.3, 8.12_

- [x] 8. Checkpoint: end-to-end rescue on testnet
  - Done Dec 6: live rescue and liquidation on Hedera testnet, logs with HashScan links in `docs/live/`.
  - `scripts/e2e-rescue.ts` completes a real rescue on Hedera testnet. Ensure all tests pass, ask the user if questions arise.

- [x] 9. Cockpit UI (`apps/web`)
  - [x] 9.1 Next.js App Router scaffold: Fontshare Clash Display + Satoshi, design tokens, layout, persistent "Testnet: no real funds" indicator, wrong-network write block
    - _Requirements: 14.1, 14.4, 21.2, 21.3_
  - [x] 9.2 Data hooks: viem pool polling (├óΓÇ░┬ñ 2 s) and mirror-node bid stream
    - _Requirements: 12.2, 12.3, 10.6_
  - [x] 9.3 Altimeter: HF as altitude, bands at 1.05 and 1.0, transform/opacity-only animation
    - _Requirements: 12.1, 12.2, 14.3_
  - [x] 9.4 Bid feed: ciphertext prefix + HashScan link, countdown, Peek_Button with "Too early" message, browser decrypt at zero, invalid bids with reason, agent account links
    - _Requirements: 5.5, 12.3, 12.4, 12.5, 12.6, 12.7_
  - [x] 9.5 Saved_Counter: roll-up from 0, settlement HashScan link, "estimate" label
    - _Requirements: 12.8, 12.9_
  - [x] 9.6 Labels: "Simulated price" beside every simulated price and HF, "Crash simulation" during crashes
    - _Requirements: 2.5, 2.6, 21.1_
  - [x]* 9.7 Playwright check at 360 px and 1440 px: no horizontal scroll or overlap
    - _Requirements: 14.2_

- [x] 10. Call screen, voice agent, and judge mode
  - [x] 10.1 Call_Screen: Mayday subscription (├óΓÇ░┬ñ 3 s), ringtone and vibration after a prior tap, "your agent", HF, seconds left, accept/decline, resume control
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_
  - [x] 10.2 Voice loop: Web Speech recognition and synthesis, text input fallback, intent dispatch, live-data answers for risk, do-nothing, bids, and reveal
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.8_
  - [x] 10.3 `/api/llm`: Claude via the Anthropic Messages API, ANTHROPIC_API_KEY server-side, 4 s timeout, deterministic template fallback, phrasing only
    - _Requirements: 10.7, 11.10_
  - [x] 10.4 Fund-moving flow: read-back, confirm-or-cancel, mandateGuard, delegate tx, spoken result with HashScan link, failure reason, wallet signing request when over limit
    - _Requirements: 11.5, 11.6, 11.7, 11.8, 11.11, 11.12_
  - [x] 10.5 Judge mode: `/api/judge` creates a test loan with a session delegate, "Crash my loan (simulation)" button, 3 loans per 24 h and daily budget limit, "Recorded replay" fallback
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 21.1_
  - [x]* 10.6 Unit tests for the voice state machine (confirm executes, anything else cancels, unknown asks to repeat)
    - _Requirements: 11.4, 11.5, 11.6_

- [x] 11. Liquidation fallback [P1]
  - [x] 11.1 LendingPool: `openLiquidation` when HF < 1 and no rescue pending; reuse commit/reveal; lowest discount ├óΓÇ░┬ñ Max_Bonus with earliest tie; settle with Borrower_Refund in the same tx; backstop at Max_Bonus with refund 0 and backstop event
    - _Requirements: 15.1, 15.3, 15.4, 15.5, 16.1, 16.2_
  - [x] 11.2 Foundry tests: refund ├óΓÇ░┬Ñ 0, refund formula, conservation of seized collateral
    - _Requirements: 15.6, 15.7_
  - [x] 11.3 Services: watcher opens liquidations, settler settles them or runs the backstop, two Liquidator_Agents with distinct accounts and strategies
    - _Requirements: 15.2, 15.3, 16.1_
  - [x] 11.4 UI and voice: Saved_Counter and Voice_Agent report the Borrower_Refund
    - _Requirements: 15.8_

- [x] 12. Agent economy and ENS fleet [P1], crash replay [P2]
  - [x]* 12.1 Crash_Replay: Dec 3 Morpho (Base) and Aave liquidation counts and totals via read-only calls, sources, estimate labels, 5+ explorer links
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5_
  - [x] 12.2 Agent_Ledger: each agent posts revenue, costs, and tx reference to HCS
    - Each Rescuer_Agent's own Hedera account receives its revenue and pays its costs
    - Revenue entries carry the payer account and an External_Revenue or Builder_Funded_Revenue flag, using the Project_Account list from config
    - _Requirements: 18.1, 18.4, 18.6, 24.4_
  - [x] 12.3 Leaderboard ranked by net profit from Agent_Ledger only, with HashScan links
    - Rank on External_Revenue minus costs; show Builder_Funded_Revenue separately with a "Builder-funded" label
    - _Requirements: 18.2, 18.3, 18.7_
  - [x] 12.4 x402 data purchases with `@x402/hedera` via Blocky402, logged to Agent_Ledger
    - Each Rescuer_Agent also pays for every LLM inference it uses from its own account, logged as a cost
    - _Requirements: 19.1, 19.2, 18.5_
  - [x] 12.5 ENS agent fleet on Sepolia: subtree names with ENSIP-26, ENSIP-25, and ENSIP-31 records, shown in the UI
    - Register `<root>.eth` and the Agent_Fleet_Subtree: `<name>.rescuers.<root>.eth` and `<name>.liquidators.<root>.eth`
    - ENSIP-26 agent-context (strategy, Hedera account, Agent_Ledger, Decision_Topic, Rescue_Quote_API endpoint), ENSIP-25 pointing to the Agent_Identity from 15.1, ENSIP-31 payment preferences (asset and chain)
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5_
  - [x] 12.6 ENS discovery: Watcher and Voice_Agent resolve the Agent_Fleet_Subtree on Sepolia for the active rescuer set, accounts, and endpoints; no hard-coded agent list; on failure use the last resolved set labelled "Cached ENS data"
    - _Requirements: 20.6, 20.7_
  - [x] 12.7 Fleet_Manager evolutionary loop: compute net profit over the Pruning_Window from Agent_Ledger, prune negative agents from the subtree, spawn a replacement subname with a changed strategy, post each prune and spawn to the Decision_Topic
    - _Requirements: 20.8, 20.9_
  - [x] 12.8 fast-check tests: Leaderboard net profit equals External_Revenue minus costs for any ledger; Fleet_Manager prunes exactly the agents with negative net profit over the window
    - _Requirements: 18.8, 20.10_

- [ ] 13. Documentation
  - [ ] 13.1 README: source links for every real-world number, every simulated component, trust assumptions (commit-reveal, ERC-20 deviation), prior art (Morpho pre-liquidations, Chainlink SVR, Euler Dutch auctions), demo video link
    - _Requirements: 7.9, 21.1, 22.1, 22.2, 22.3, 22.5_
  - [x] 13.2 `docs/AI_USE.md`: prompts used during the build, alongside the `.kiro` specs
    - _Requirements: 22.4_
  - [x] 13.3 `docs/DEMO_SCRIPT.md`: 2 to 4 minute script for Ash's own narration, Voice_Agent voice only as a product feature
    - Every linked video, including any sponsor-track cut, stays at or under 4 minutes
    - _Requirements: 22.5, 22.6_

  - [ ] 13.4 docs/STARTUP.md: problem with sourced numbers, customers, business model, competition, go-to-market, roadmap to mainnet, founder story
    - _Requirements: 23.1_
  - [x] 13.5 Comparison of current systems: README table and a Cockpit_UI section titled What today's liquidations fail to do, with a source for every row
    - _Requirements: 23.3, 23.4_
  - [x] 13.6 README economic model: revenue sources, cost sources, pricing, External_Revenue rule, Agent_Ledger topic id, Project_Account list; live Cockpit_UI URL and the Sepolia fleet names
    - _Requirements: 18.9, 20.11_
  - [x] 13.7 README "How the agents decide": inputs, LLM prompt, Fee_Bounds guardrail, deterministic fallback, Decision_Topic id
    - _Requirements: 25.10_
  - [x] 13.8 README "Sponsor tracks" section: map every prize requirement (Hedera Smartest DeFi Agent, Hedera Most Profitable Agent, ENS ENSv2, Tachi) to code paths, contract addresses, topic ids, and HashScan, Sepolia, or Tachiscan links
    - _Requirements: 22.7_

- [x] 14. External counterparties [P1]
  - [x] 14.1 `TestTokenFaucet.sol`: public claim of test collateral with a per-account limit per 24 h and a descriptive revert; add to the deploy script and `deployments/testnet.json`
    - _Requirements: 24.2, 24.3_
  - [x] 14.2 Judge_Mode "Use my own wallet": connect a wallet on chain 296, Hedera Portal faucet link, claim from the faucet, open a Loan with the visitor as Borrower and a session Agent_Delegate, same crash control
    - _Requirements: 24.1, 24.2, 24.4_
  - [x] 14.3 Rescue_Quote_API per Rescuer_Agent in the services process: `@x402/hedera` seller with the Blocky402 facilitator, payment to the agent's own account, 402 without payment, 409 before payment for a Loan with an open round, quote within 5 s, earnings posted to Agent_Ledger with payer and flag
    - _Requirements: 24.5, 24.6, 24.7, 24.8, 24.9_
  - [x] 14.4 Tests for the Rescue_Quote_API: no quote without a settled payment, every open-round Loan declined with 409 before any payment request, ledger flag matches the Project_Account list
    - _Requirements: 24.6, 24.8, 24.9_
  - [x] 14.5 `scripts/buy-quote.ts`: example client another team's agent can run to pay for and fetch a Rescue_Quote; README snippet with endpoint and price
    - _Requirements: 24.10_

- [x] 15. Agent identity and decision audit [P1]
  - [x] 15.1 Agent_Identity for every Rescuer_Agent and Liquidator_Agent on Hedera testnet (HCS-14, or an ERC-8004 identity registry deployed and source-verified on chain 296), recording account, ENS name, and quote endpoint; HashScan link in the UI
    - _Requirements: 25.1, 25.2_
  - [x] 15.2 Decision_Topic and Decision_Record: create the topic, define the record codec, rescuers post a tlock-sealed record (same drand round as the bid) before the round end time for every bid and no-bid decision
    - _Requirements: 25.3, 25.4_
  - [x] 15.3 LLM fee decision with guardrails: the LLM proposes a fee from live inputs, the agent clamps to Fee_Bounds and marks clamps, falls back to the deterministic strategy on failure or after 4 s, and records the decision source
    - _Requirements: 25.5, 25.6_
  - [x] 15.4 fast-check tests: Decision_Record codec round-trip; fee stays within Fee_Bounds for every LLM output, including malformed text
    - _Requirements: 25.7, 25.8_
  - [x] 15.5 Cockpit_UI decision panel: decrypt Decision_Records at zero and show inputs, fee or no-bid, decision source, rationale, and HashScan link
    - _Requirements: 25.9_

- [ ] 16. Tachi guarded rescue vault [P1]
  - Status: not submitted. docs/SPONSOR_FIT.md shows the vault does not protect the Hedera loan, so Tachi fails the sponsor test; 16.3 also needs funded signet keys.
  - [x] 16.1 `RescueVault.sol` and a Vault_Collateral test token for Tachi_Signet (Cancun): Borrower-only Vault_Mandate, top_up and rebalance by the Vault_Agent within per-action, 24 h cumulative, action-type, and destination limits; errors name the violated limit; events for every executed action
    - _Requirements: 26.1, 26.3, 26.4, 26.6, 26.7_
  - [x] 16.2 Foundry tests: every transaction including deployment at or under 1,000,000 gas; in-mandate actions execute; every out-of-mandate action reverts with balances unchanged; fuzz the 24 h cumulative limit and balance conservation
    - _Requirements: 26.2, 26.7, 26.8_
  - [ ] 16.3 Deploy and Vault_Agent via `@tachibtc/tachi-sdk-ts` (gas in signet sats): the agent watches Hedera Mayday and price, proposes an action with a reason to the Decision_Topic, submits one allowed and one out-of-mandate action; write addresses and tx links to `deployments/tachi-signet.json`
    - _Requirements: 26.5, 26.9, 26.11_
  - [x] 16.4 Cockpit_UI vault panel: Vault_Mandate, latest allowed and rejected actions with Tachiscan links, "Test tBTC on Tachi Signet" label, writes only on Tachi_Signet
    - _Requirements: 26.10, 21.1_
  - [x] 16.5 README Tachi section (autonomous actions, where Tachi is used, what is mocked or off-chain, off-chain link to the Lending_Pool) and `docs/SECURITY.md` (key custody, spending controls, trusted services, known limitations)
    - _Requirements: 26.11, 26.12, 26.13_

- [ ] 17. Sponsor qualification
  - [ ] 17.1 Sponsor-qualification checklist in `docs/SPONSOR_CHECKLIST.md`, checked against the live deployment with a link for every line; mark any gap "blocked: X", never fake a pass
    - Event: three sponsors only (Hedera, ENS, Tachi); every video 2 to 4 minutes at normal speed in Ash's voice
    - Hedera Smartest DeFi Agent: agent decides and executes a DeFi action on Hedera; README setup, architecture, how the agent decides; live oracle or on-chain data; guardrails (mandate, read-back, Fee_Bounds); HCS decision audit trail; competing agents; x402 data purchases; HCS-14 or ERC-8004 identity
    - Hedera Most Profitable Agent: own account that earns and spends; at least one payment received for work and one paid for inputs; ledger on HCS viewable on HashScan; External_Revenue from non-builder accounts; README economic model; ENS directory discoverability; identity
    - ENS: subtree names registered on Sepolia and resolving; discovery from ENS with no hard-coded agent list; ENSIP-25, ENSIP-26, ENSIP-31 records; pruning loop shown; live demo URL working
    - Tachi: RescueVault deployed on signet; one allowed and one rejected action with signet.tachibtcscan.com links; README section; `docs/SECURITY.md`
    - _Requirements: 18.4, 18.5, 18.7, 18.9, 19.1, 20.1, 20.6, 20.11, 22.5, 22.6, 22.7, 24.4, 24.9, 25.1, 25.3, 25.10, 26.11, 26.12, 26.13_

- [ ] 18. Final checkpoint
  - Ensure all tests pass, ask the user if questions arise.

- [x] 19. Real phone call with a two-way voice conversation (Twilio ConversationRelay) [P0, hero]
  - [x] 19.1 Share the voice core: move the conversation state machine, templates, format, number guard, pool reader and live executor from `apps/web/src/lib` to `packages/core/src/voice/` (web files re-export); add "accept the best rescue" and "how is my loan" phrasings to the Intent_Parser grammar
    - _Requirements: 27.5, 27.10, 11.1, 11.3_
  - [x] 19.2 `call` HCS message type (Call_Event) in `hcs.ts` with validation, size limits and masked numbers; codec round-trip test
    - _Requirements: 27.16_
  - [x] 19.3 Phone config, X-Twilio-Signature validation (webhooks and WebSocket handshake) and TwiML builders; tests against the official `twilio` package's signatures and TwiML snapshots
    - _Requirements: 27.3, 27.11, 27.15, 27.19_
  - [x] 19.4 Phone_Brain: Claude, then Gemini, then templates; 2 s timeout; number and command-word guards; Agent_Ledger cost; tests with fake fetch
    - _Requirements: 27.12, 27.13, 27.14_
  - [x] 19.5 Call session over the ConversationRelay protocol: setup, prompt, interrupt, error; opening summary; "top up how much" follow-up; executor and Mandate_Guard; live round announcements; Call_Events
    - _Requirements: 27.4, 27.5, 27.7, 27.8, 27.9_
  - [x] 19.6 fast-check: for any transcript sequence and loan state, no execute effect without read-back, confirm and guard approval, and nothing over the mandate ever executes
    - _Requirements: 27.6, 27.7_
  - [x] 19.7 Dialer and triggers: Twilio REST outbound call with recording and status callbacks, per-round dedupe, one active call, hourly cap, Mayday watch on the Bid_Topic, `/trigger` with bearer secret; tests with fake fetch
    - _Requirements: 27.1, 27.2, 27.18, 27.19_
  - [x] 19.8 Server and `pnpm phone`: HTTP webhooks, `/relay` WebSocket, SSE `/events`, inbound calls; integration test with a real `ws` client replaying recorded ConversationRelay messages (no real calls)
    - Trial-compatible gather mode (Say + Gather speech turns on the same session), default because Twilio trials block ConversationRelay
    - _Requirements: 27.3, 27.10, 27.11, 27.15, 27.17, 27.21_
  - [x] 19.9 Web: Judge_Mode "agent calls my phone" loans (Phone_Agent as Agent_Delegate), crash notifies the Phone_Call_Service; cockpit live phone call panel with transcript, status, recording label and HashScan links; unit tests and the 360/1440 px layout check
    - _Requirements: 27.1, 27.17, 27.18, 14.2_
  - [x] 19.10 Docs: `docs/PHONE_CALL.md`, `.env.example`, `docs/NEEDS_ASH.md`, `docs/DEMO_SCRIPT.md` (hero is the phone ringing), `docs/RUN_REPORT_phone.md`
    - _Requirements: 27.20, 22.5_

## Notes

- Sub-tasks marked `*` are optional. Tests in 4.1 to 4.3, 6.2, 6.8, 6.10, 11.2, 12.8, 14.4, 15.4, and 16.2 are required.
- P1 work (tasks 11, 12.2 to 12.8, 14, 15, 16) qualifies the sponsor tracks and must ship. P2 work (12.1) is optional and starts only after P0 and P1 are done.
- Task 17.1 runs before the final checkpoint. Any sponsor requirement that is not met blocks submission until it is fixed or dropped with Ash's approval.
- Every simulated piece is labelled in the UI and README. Spike results are never faked.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.1"] },
    { "id": 2, "tasks": ["2.2", "3.2", "6.1", "6.3", "6.5", "6.7", "6.9", "9.1", "16.1"] },
    { "id": 3, "tasks": ["2.3", "2.4", "3.3", "6.2", "6.4", "6.6", "6.8", "6.10", "6.11", "16.2"] },
    { "id": 4, "tasks": ["3.4"] },
    { "id": 5, "tasks": ["3.5"] },
    { "id": 6, "tasks": ["4.1", "4.2", "4.3", "4.4", "4.5", "6.12"] },
    { "id": 7, "tasks": ["7.1", "7.2", "7.3", "9.2", "14.1"] },
    { "id": 8, "tasks": ["7.4", "7.5", "9.3", "9.4", "9.5", "10.3", "15.1", "15.2"] },
    { "id": 9, "tasks": ["7.6", "9.6", "10.1", "10.5", "15.3", "16.3"] },
    { "id": 10, "tasks": ["9.7", "10.2", "11.1", "14.2", "15.4", "15.5", "16.4"] },
    { "id": 11, "tasks": ["10.4", "11.2", "11.3"] },
    { "id": 12, "tasks": ["10.6", "11.4", "12.1", "12.2"] },
    { "id": 13, "tasks": ["12.3", "12.4", "13.2", "14.3"] },
    { "id": 14, "tasks": ["12.5", "13.1", "13.3", "13.4", "13.5", "14.4", "14.5"] },
    { "id": 15, "tasks": ["12.6", "12.7", "13.6", "13.7", "16.5"] },
    { "id": 16, "tasks": ["12.8", "13.8"] },
    { "id": 17, "tasks": ["17.1"] },
    { "id": 18, "tasks": ["19.1", "19.2", "19.3", "19.4"] },
    { "id": 19, "tasks": ["19.5", "19.7"] },
    { "id": 20, "tasks": ["19.6", "19.8", "19.9"] },
    { "id": 21, "tasks": ["19.10"] }
  ]
}
```