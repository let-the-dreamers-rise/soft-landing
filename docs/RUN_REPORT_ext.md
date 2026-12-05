# Run report: kiro/ext (tasks 13, 14, 16)

Branch `kiro/ext`, not pushed. Scope: documentation (13), external counterparties and the x402 quote API (14), and the Tachi guarded rescue vault (16). Other runs own the other tasks.

## Done (implemented, tests pass, ticked)

| Task | What | Tests |
|---|---|---|
| 14.2 | Judge_Mode "Use my own wallet" at `/judge/wallet`: connect on chain 296, Hedera Portal faucet link, faucet claim with a readable `ClaimTooSoon` message, loan opened with the visitor as borrower and a session Agent_Delegate kept in `sessionStorage`, and the "Crash my loan (simulation)" control. Checked at 360 px and 1440 px | `apps/web/src/lib/ownWallet.test.ts` (7, including a fast-check property that a planned loan always opens at HF 1.20 or above) |
| 14.3 | Rescue_Quote_API (`services/src/quote`): one `@x402/hedera` seller per rescuer agent, Blocky402 testnet facilitator, payment to the agent's own account. Order of checks: 404/400, then 409 for an open round **before** any payment request, then 402, then quote computation (4 s cap) before settlement, then settlement, then the Agent_Ledger post with payer and flag. Fails closed (503) if the pool cannot be read. HCS ledger sink and an HTTP server with `/agents` directory | 20 unit and property tests, plus HTTP server and HCS sink tests. **Live:** `LIVE_X402=1` builds a real 402 against Blocky402 (it advertises `hedera:testnet`, fee payer 0.0.7162784) |
| 14.4 | Tests: no quote without a settled payment (rejected payment, failed settlement, compute timeout); every open-round loan gets a 409 with zero verify or settle calls (fast-check, with and without a payment header, plus a race where a round opens between verification and settlement); the ledger flag matches the Project_Account list (fast-check, end to end through the API) | `quoteApi.test.ts` |
| 14.5 | `scripts/buy-quote.ts` (`pnpm buy-quote`): example x402 buyer that refuses anything but HBAR on `hedera:testnet`, prices above `--max`, or an unexpected payee. README snippet with endpoint, price and the 402/409/200 behaviour | `buyQuote.test.ts` (end to end through the real quote API with a fake facilitator) |
| 14 | Parent ticked: 14.1 to 14.5 done | |
| 16.1 | `RescueVault.sol` and `VaultToken.sol` were already in the tree. This run fixed the deploy test so it can write `deployments/` | `forge test --match-path "test/tachi/*"`: 25 pass |
| 16.2 | Added `RescueVaultFuzz.t.sol`: model-based fuzz of random action sequences (amount, gap, type, bad caller or destination) against a reference sliding-window model: executes exactly when in mandate, rejected actions change no balance, every 24 h interval stays at or under the limit, tokens are conserved. Plus a fuzzed daily-limit edge test. The existing gas and invariant tests cover the 1,000,000 gas cap | Foundry |
| 16.4 | Cockpit_UI vault panel at `/tachi`: live Vault_Mandate, vault balance, 24 h meter, latest allowed and rejected actions decoded from Tachi receipts (the rejected one names the violated limit), Tachiscan links, the "Test tBTC on Tachi Signet" label. Read-only by design (see 16.3). A labelled demo-data preview is at `/lab/tachi`. Checked at 360 px and 1440 px | `apps/web/src/lib/tachiVault.test.ts` (4) |
| 16.5 | README Tachi section (what the agent does on its own, where Tachi is used, what is mocked or off-chain, including the off-chain link to the Lending_Pool) and `docs/SECURITY.md` (key custody, spending controls, trusted services, known limitations) | Docs |
| 13.2 | `docs/AI_USE.md`: who did what, every build prompt, where the record lives | Docs |
| 13.3 | `docs/DEMO_SCRIPT.md`: 3:30 timed script with the Dec 3 number in the first 10 s and the hero inside 60 s, in Ash's own voice | Docs |

## Blocked, and why

| Task | State | Blocked on |
|---|---|---|
| 16.3 | **Code done and tested, not deployed.** `services/src/tachi`: an executor on `@tachibtc/tachi-sdk-ts` (BIP-340 signing, VTXO selection, signet-sat gas, gas limit capped at 1,000,000, receipt polling), the Vault_Agent (Mayday or a 5% drop within 1 h triggers a proposal sized inside the on-chain mandate; the proposal goes to the Decision_Topic with `reasonHash = keccak256(reason)`), and a runner that deploys, makes one allowed and one deliberately rejected action, and writes `deployments/tachi-signet.json`. 17 tests, plus a live read-only signet check: VaultToken 415,076 gas, RescueVault 791,003 gas | Two funded Tachi Signet keys and a Hedera operator key (none in `.env`). See `docs/NEEDS_ASH.md` item 1 |
| 13.1 | README written: every real-world number sourced, simulated pieces, trust assumptions (commit-reveal, ERC-20 deviation), prior art | The demo video link: Ash records the video |
| 13.4 | `docs/STARTUP.md` was already complete except two sections | The founder story (must not be agent-written) and the startup-track rules from the ETHGlobal dashboard |
| 13.6 | README economic model written: revenue, costs, pricing, the External_Revenue rule, Project_Account table | The Agent_Ledger topic id, the account list, the live URL and the Sepolia fleet names. These are deploy outputs of other runs' tasks (1.2, 12.x, 18) and are marked **pending** |
| 13.7 | README "How the agents decide" written: inputs, the LLM proposal, Fee_Bounds clamp, deterministic fallback, sealed Decision_Records | The Decision_Topic id (task 15.2), and the exact prompt text, which lives in the rescuer code another run is writing (task 15.3). The README describes the spec, so check it against that code at merge |
| 13.8 | README "Sponsor tracks" section written: every requirement of the four tracks mapped to code paths | Contract addresses, topic ids, and HashScan, Sepolia and Tachiscan links, all deploy outputs. Each is marked **pending**, never faked |

## Notes for the merge

- **Files outside this run's area, kept small:** `package.json` (root: `quote-api` and `buy-quote` scripts), `services/package.json` (test, quote and tachi scripts and deps), `apps/web/package.json` (`@tachibtc/tachi-sdk-ts`), `.env.example` (appended sections), `deployments/.gitkeep`, `pnpm-lock.yaml`. `apps/web/AGENTS.md` was generated by `next dev`, and Next asks for it to be committed.
- **The own-wallet panel posts to `/api/judge/crash`** with `{ loanId, mode: "own-wallet" }`. Align this with the Judge_Mode route from task 10.5, or pass `crashEndpoint`.
- **Agent_Ledger schema:** quote sales post `type: "ledger"` with two extra fields, `payer` and `flag` (Requirement 18.6). The strict core validator in `packages/core/src/hcs.ts` accepts only the original seven keys, so task 12.2 must add `payer` and `flag` there, or readers will skip these entries.
- **Vault proposals** post `type: "vault_proposal"` to the Decision_Topic. Decision-panel readers should treat it as its own message type.
- **Pre-existing failure, not from this run:** a full `forge test` fails to compile `test/LendingPoolLiquidation.t.sol` with stack too deep (another run's task 11). The Tachi suites pass on their own with `--match-path "test/tachi/*"`.
- Temporary screenshots and the screenshot script are in `D:\slshots`, and dev server logs are in `%TEMP%\slnext.*`. Both are outside the repo; the run rules forbid deleting files outside this folder, so they were left for Ash to remove.

## How to verify

```bash
cd services && npx vitest run              # 45 pass (live checks skipped)
LIVE_X402=1 npx vitest run src/quote/live.blocky402.test.ts
LIVE_TACHI=1 npx vitest run src/tachi/live.tachi.test.ts
cd apps/web && npx vitest run && npx next build   # 95 pass, build OK
cd contracts && forge test --match-path "test/tachi/*"   # 25 pass
```
