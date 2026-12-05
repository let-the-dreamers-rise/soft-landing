# Needs Ash

Everything here was built to read its secret from `.env` and is covered by fixture or mock tests. Fill these in, then re-run.

| Item | Needed for | Env var | Status |
| --- | --- | --- | --- |
| Hedera testnet operator account (portal.hedera.com) | HCS topics, agent accounts, spike, e2e | `OPERATOR_ID`, `OPERATOR_KEY` | missing |
| Five agent accounts (3 rescuers, 2 liquidators), each its own ECDSA account | `pnpm services` | `RESCUER_n_*`, `LIQUIDATOR_n_*` (run `pnpm --filter @soft-landing/services bootstrap` after the operator is set) | missing |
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
