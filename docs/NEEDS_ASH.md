# Needs Ash

Everything here was built to read its secret from `.env` and is covered by fixture or mock tests. Fill these in, then re-run.

| Item | Needed for | Env var | Status |
| --- | --- | --- | --- |
| Hedera testnet operator account (portal.hedera.com) | HCS topics, agent accounts, spike, e2e | `OPERATOR_ID`, `OPERATOR_KEY` | missing |
| Five agent accounts (3 rescuers, 2 liquidators), each its own ECDSA account | `pnpm services` | `AGENT_KEY_<NAME>` in `.env.agents` and `deployments/agents-testnet.json`, both written by `pnpm --filter @soft-landing/services agents:setup` after the operator is set | missing |
| Funded EVM key on Hedera testnet | `forge script Deploy`, services txs | `EVM_PRIVATE_KEY` | missing |
| Anthropic key | voice phrasing and rescuer fee decisions (fallbacks used without it) | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | missing |
| Sepolia key and RPC | ENS fleet | see `.env.example` | missing |
| Pyth Hermes API key | optional live price | none (not built) | Hermes returns 401 without a key; SimulatedFeed is used and labelled |
## From the UI run (tasks 9 and 10, branch kiro/ui)

None of these secrets were in this worktree's environment, so the code reads them from env, `.env.example` lists them, and the tests use fakes. Nothing ran on a live network.

1. **Deployment values for the cockpit.** After the contracts run deploys (`deployments/testnet.json`), set these in Vercel and in `apps/web/.env.local`:
   - `NEXT_PUBLIC_POOL_ADDRESS` (LendingPool), `NEXT_PUBLIC_FEED_ADDRESS` (SimulatedFeed), `NEXT_PUBLIC_BID_TOPIC_ID` (Bid_Topic).
   - Optional: `NEXT_PUBLIC_DEMO_LOAN_ID`, the loan the home page follows when the visitor has none.

   Until these are set, the cockpit shows "Not connected to a deployment yet" with no numbers.
2. **Judge mode key (server only).** `JUDGE_PRIVATE_KEY` is the deployer key that owns the SimulatedFeed and the test tokens. It falls back to `EVM_PRIVATE_KEY`. `JUDGE_DAILY_HBAR_BUDGET` defaults to 60. Each judge loan sends 3 testnet HBAR to its session delegate for gas. Fund the account from the Hedera Portal faucet.
3. **`ANTHROPIC_API_KEY`** in Vercel (server env). The default model is now `claude-haiku-5-5`, because `claude-3-5-haiku-latest` is retired. Haiku 5.5 rejects `temperature`, so the request sends a low `effort` instead. Before the demo, check one real call returns `source: "llm"`.
4. **Agent_Ledger cost posting for the voice agent.** It needs `OPERATOR_ID`, `OPERATOR_KEY` and `LEDGER_TOPIC_ID`. `VOICE_AGENT_ACCOUNT_ID` is optional. Without them, each Claude cost entry goes to the server log only.
5. **Record the replay.** After one real judge run settles, click "Download this run as a recorded replay" in the cockpit. Commit the file as `apps/web/public/replays/judge-run.json`. Until then, `/replay` says no recording is published and links to the live cockpit and the labelled design demo.
6. **One real end-to-end check on a phone.** The steps are: get a test loan, arm call alerts, crash it, answer, say "land it" then "confirm", and watch the Saved counter and its HashScan link. This needs the services process (watcher, rescuers, settler) from the other runs.
Things an AI run could not do: missing secrets, accounts, recordings, or decisions only Ash can make. Each item says what to do and what it unblocks.

## From the kiro/ext run (tasks 13, 14, 16)

### Secrets and funded accounts (all free testnet or signet funds)

1. **Two Tachi Signet keys with signet sats.** Generate two 32-byte hex keys, fund both from the Tachi signet faucet, and set `TACHI_BORROWER_KEY` and `TACHI_AGENT_KEY` in `.env`. Then run `forge build --root contracts` and `pnpm --filter @soft-landing/services tachi` with `HEDERA_LOAN_ID`, `BID_TOPIC_ID`, `DECISION_TOPIC_ID`, `OPERATOR_ID` and `OPERATOR_KEY` set. This deploys the RescueVault, makes one allowed and one rejected action, and writes `deployments/tachi-signet.json`. **Unblocks:** task 16.3, the Tachi rows of the README, and the `/tachi` panel (copy the vault, borrower and two tx hashes into the `NEXT_PUBLIC_TACHI_*` variables).
   - The signet RPC is up and the deploys fit the gas cap: a read-only simulation measured VaultToken at 415,076 gas and RescueVault at 791,003.
2. **Hedera operator** (`OPERATOR_ID`, `OPERATOR_KEY`, from portal.hedera.com, 100 free HBAR a day). Needed by the deploy, the HCS topics, and the quote-sale and vault-proposal messages.
3. **One Hedera testnet account per rescuer agent**, for `QUOTE_AGENTS` (use the accounts `agents:setup` created, from `deployments/agents-testnet.json`) (`name:account:minBps:maxBps[:priceTinybars]`). Quote payments settle to these accounts, so they must be the agents' own accounts.
4. **A buyer account for the x402 demo** (`BUYER_ACCOUNT_ID`, `BUYER_PRIVATE_KEY`): ideally an account owned by someone outside the team, so the sale is real External_Revenue. Then run `pnpm buy-quote -- --url <quote url>`. Without it, the quote API is tested only against a fake facilitator (plus a live 402 check against Blocky402).

### Deploy outputs the README is waiting for

The README marks each missing value **pending**. Fill these in when the other runs' deploys land (they are not this run's tasks):

- Hedera contract addresses and the `NEXT_PUBLIC_*` addresses for `/judge/wallet` (`LENDING_POOL_ADDRESS`, faucet, tBTC, feed), from `deployments/testnet.json`.
- Bid_Topic, Agent_Ledger and Decision_Topic ids.
- The `PROJECT_ACCOUNTS` list: operator, Judge_Mode funder, watcher, settler, Fleet_Manager, every agent, and the Tachi keys.
- The live Vercel URL, the public quote API URL, and the Sepolia ENS root and fleet names.
- ~~`/api/judge/crash`~~ Done on main: the own-wallet panel posts `{ action: "crash", loanId, mode: "own-wallet" }` to `/api/judge`.

### Only Ash can do these

- **Demo video**, 2 to 4 minutes, in your own voice, not sped up ([docs/DEMO_SCRIPT.md](DEMO_SCRIPT.md)). Link it at the top of the README. **Unblocks:** task 13.1.
- **Founder story** in `docs/STARTUP.md` (it says not to let an agent write it), and the **startup-track rules** pasted from the ETHGlobal dashboard. **Unblocks:** task 13.4.
- **Prompts from the other three parallel runs** and any spec-editing prompts, added to [docs/AI_USE.md](AI_USE.md).
## Agents run (tasks 12 and 15, branch kiro/agents)

No secrets were available in this worktree (no `.env`), so nothing was written on chain. Every on-chain step has a script, tests with fixtures or mocks, and these inputs missing. All are testnet: Hedera testnet and Sepolia, free faucets, no money.

1. **Hedera operator** in `.env`: `OPERATOR_ID`, `OPERATOR_KEY`, `EVM_PRIVATE_KEY` (Hedera Portal faucet). Then:
   - `pnpm -r build`
   - `pnpm --filter @soft-landing/services agents:setup` creates the Decision_Topic, the identity topic, the Agent_Ledger topic (if `LEDGER_TOPIC_ID` is empty), 5 agent accounts with 5 test HBAR each (25 HBAR total), `deployments/agents-testnet.json`, `deployments/project-accounts.json` and `.env.agents` (agent keys, gitignored).
   - From `contracts/`: `forge script script/DeployIdentity.s.sol --rpc-url hedera_testnet --broadcast`, then verify on HashScan (command in `docs/AGENTS.md`). Put the address in `IDENTITY_REGISTRY_ADDRESS`.
   - `pnpm --filter @soft-landing/services identity:register`.
2. **Anthropic**: `ANTHROPIC_API_KEY` (and optionally `ANTHROPIC_MODEL`). Without it the agents decide with the deterministic strategy and the Decision_Records say so.
3. **ENS on Sepolia**: a Sepolia wallet key in `SEPOLIA_PRIVATE_KEY` with Sepolia ETH from a faucet. Register the root name (for example `softlanding.eth`, set `ENS_ROOT`) once by hand on https://sepolia.app.ens.domains with that wallet. The ENSv2 ETH Registrar takes payment in ERC-20s, and Sepolia has MockUSDC/MockDAI for this. The ENS App sets the wallet's Permissioned Resolver on the name. Then run `pnpm --filter @soft-landing/services ens:fleet`.
4. **HBAR price for the ledger**: set `HBAR_USD_MICROS` (for example `50000` for $0.05). It converts HBAR costs to the ledger's micro-USD unit and is labelled an estimate.
5. **Web env on Vercel**: `NEXT_PUBLIC_LEDGER_TOPIC_ID`, `NEXT_PUBLIC_DECISION_TOPIC_ID`, `NEXT_PUBLIC_ENS_ROOT`, `NEXT_PUBLIC_IDENTITY_REGISTRY` (all public ids).
6. ~~**Navigation**~~ Done on main: the header links Cockpit, Agents, Dec 3 crash, Replay and Tachi vault.
7. ~~**Wiring**~~ Done on main: `pnpm services` runs `runRescuerRound()` on each Mayday for every rescuer the ENS fleet lists, starts the x402 data desk on `DATA_DESK_PORT` (8403), and posts each winning agent's revenue to the Agent_Ledger.

## From the winner benchmark run (Dec 6)

- **Outreach for external users.** Post the message in [docs/PITCH.md](PITCH.md#outreach-for-real-external-users) once the quote API and the live URL are up. Hedera's rubric gives 35% to Success and Validation, and Most Profitable Agent counts only revenue from accounts we do not control. Today that count is zero.
- **Hero GIF.** After recording, cut 6 to 8 seconds (bids decrypt, "land it", Saved counter) to `docs/media/hero.gif` and replace the placeholder at the top of the README.
- **Carrier call, yes or no.** The phone "rings" through the web app (ringtone and vibration, full screen from the home screen via the new manifest). A real incoming carrier call would be closer to Tap2ETH's physical moment, but telephony APIs need an account and their free trials have terms; the spend-nothing rule says ask you first. Default: no carrier call.
- **License.** The repo is now MIT. If you prefer Apache-2.0 (adds a patent grant) or a source-available license for the startup, swap `LICENSE` before the repo goes public.
- **Submission text.** [docs/PITCH.md](PITCH.md) has the description, how-it's-made and partner notes. Fill each `<�>` with a real link and delete any sentence whose proof is not live.
