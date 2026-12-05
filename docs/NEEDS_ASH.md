# Needs Ash

Things an AI run could not do: missing secrets, accounts, recordings, or decisions only Ash can make. Each item says what to do and what it unblocks.

## From the kiro/ext run (tasks 13, 14, 16)

### Secrets and funded accounts (all free testnet or signet funds)

1. **Two Tachi Signet keys with signet sats.** Generate two 32-byte hex keys, fund both from the Tachi signet faucet, and set `TACHI_BORROWER_KEY` and `TACHI_AGENT_KEY` in `.env`. Then run `forge build --root contracts` and `pnpm --filter @soft-landing/services tachi` with `HEDERA_LOAN_ID`, `BID_TOPIC_ID`, `DECISION_TOPIC_ID`, `OPERATOR_ID` and `OPERATOR_KEY` set. This deploys the RescueVault, makes one allowed and one rejected action, and writes `deployments/tachi-signet.json`. **Unblocks:** task 16.3, the Tachi rows of the README, and the `/tachi` panel (copy the vault, borrower and two tx hashes into the `NEXT_PUBLIC_TACHI_*` variables).
   - The signet RPC is up and the deploys fit the gas cap: a read-only simulation measured VaultToken at 415,076 gas and RescueVault at 791,003.
2. **Hedera operator** (`OPERATOR_ID`, `OPERATOR_KEY`, from portal.hedera.com, 100 free HBAR a day). Needed by the deploy, the HCS topics, and the quote-sale and vault-proposal messages.
3. **One Hedera testnet account per rescuer agent**, for `QUOTE_AGENTS` (`name:account:minBps:maxBps[:priceTinybars]`). Quote payments settle to these accounts, so they must be the agents' own accounts.
4. **A buyer account for the x402 demo** (`BUYER_ACCOUNT_ID`, `BUYER_PRIVATE_KEY`): ideally an account owned by someone outside the team, so the sale is real External_Revenue. Then run `pnpm buy-quote -- --url <quote url>`. Without it, the quote API is tested only against a fake facilitator (plus a live 402 check against Blocky402).

### Deploy outputs the README is waiting for

The README marks each missing value **pending**. Fill these in when the other runs' deploys land (they are not this run's tasks):

- Hedera contract addresses and the `NEXT_PUBLIC_*` addresses for `/judge/wallet` (`LENDING_POOL_ADDRESS`, faucet, tBTC, feed), from `deployments/testnet.json`.
- Bid_Topic, Agent_Ledger and Decision_Topic ids.
- The `PROJECT_ACCOUNTS` list: operator, Judge_Mode funder, watcher, settler, Fleet_Manager, every agent, and the Tachi keys.
- The live Vercel URL, the public quote API URL, and the Sepolia ENS root and fleet names.
- `/api/judge/crash`: the own-wallet panel posts `{ loanId, mode: "own-wallet" }` to it. The Judge_Mode run (task 10.5) must accept this route, or the panel's `crashEndpoint` prop must point to its route.

### Only Ash can do these

- **Demo video**, 2 to 4 minutes, in your own voice, not sped up ([docs/DEMO_SCRIPT.md](DEMO_SCRIPT.md)). Link it at the top of the README. **Unblocks:** task 13.1.
- **Founder story** in `docs/STARTUP.md` (it says not to let an agent write it), and the **startup-track rules** pasted from the ETHGlobal dashboard. **Unblocks:** task 13.4.
- **Prompts from the other three parallel runs** and any spec-editing prompts, added to [docs/AI_USE.md](AI_USE.md).
