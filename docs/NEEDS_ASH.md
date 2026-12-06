# Needs Ash

One list, in the order to do it. Everything an AI run could do on Hedera testnet and Sepolia is done and linked in the README; what is left needs your accounts, your voice or your decisions. Testnet only, no money.

## Already done for you (Dec 6)

- `.env` has `EVM_PRIVATE_KEY` and `JUDGE_PRIVATE_KEY` (new ECDSA account [0.0.11756482](https://hashscan.io/testnet/account/0.0.11756482), about 248 HBAR left), the topic ids, `IDENTITY_REGISTRY_ADDRESS`, `HBAR_USD_MICROS=49365` (Coinbase spot on Dec 6, an estimate), the e2e borrower and delegate keys, the Phone_Agent key and `CALL_TOPIC_ID`. `.env.agents` has the agent keys. Both are gitignored; no key was printed or committed.
- Market v2, identity registry, five agents, ENS fleet, live rescue and liquidation, Fleet_Manager prune: see [RUN_REPORT.md](RUN_REPORT.md) and [docs/live](live).
- `apps/web/.env.local` has the public `NEXT_PUBLIC_*` ids, so `pnpm web` shows the live pool.

## To do

1. **Anthropic key.** Put `ANTHROPIC_API_KEY` in `.env` (and in Vercel, server-side). Without it every agent decision and voice reply uses the deterministic fallback, and the live Decision_Records say `deterministic`. After setting it, run `pnpm e2e` once and check a Decision_Record on the [Decision_Topic](https://hashscan.io/testnet/topic/0.0.11756568) says `llm` or `llm_clamped`.
2. **Top up the rescuers.** The three spawned rescuers have about 4.4 HBAR each; a live round costs each about 0.3 HBAR. Send 20 HBAR each from the operator (HashScan or `TransferTransaction`) to [0.0.11757611](https://hashscan.io/testnet/account/0.0.11757611), [0.0.11757622](https://hashscan.io/testnet/account/0.0.11757622), [0.0.11757633](https://hashscan.io/testnet/account/0.0.11757633). The operator has about 532 HBAR.
3. **Vercel.** Deploy `apps/web`. Copy the values from `apps/web/.env.local` into the project's env, plus server-side `JUDGE_PRIVATE_KEY`, `ANTHROPIC_API_KEY`, `OPERATOR_ID`, `OPERATOR_KEY`, `LEDGER_TOPIC_ID`. Then put the URL at the top of the README ("Live cockpit" row) and in `docs/SPONSOR_CHECKLIST.md`.
   - Use a **separate** `JUDGE_PRIVATE_KEY` from the services key if both run at once: two processes sending from one EVM key collide on nonces (seen in a live run). `pnpm --filter @soft-landing/services evm:account 100 JUDGE_PRIVATE_KEY` makes one, but first remove the current `JUDGE_PRIVATE_KEY` line from `.env`.
4. **Always-on services.** Run `pnpm services` (watcher, settler, five agents from ENS, x402 data desk, ledger, and the phone agent when Twilio is set) on a free always-on host, so judges' crashes get rescued at any time. It needs `.env` and `.env.agents`. Optionally `pnpm quote-api` with `QUOTE_AGENTS` set to the rescuer accounts from `deployments/agents-testnet.json` and `QUOTE_PUBLIC_URL`.
5. **Real phone call (the hero).** Follow [PHONE_CALL.md](PHONE_CALL.md) steps 1, 2, 4, 5 and 7: Twilio trial account, verify your number, enable India, start `cloudflared`, and set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `BORROWER_PHONE_NUMBER`, `PHONE_PUBLIC_URL`, `NEXT_PUBLIC_PHONE_CALLS=1`, `NEXT_PUBLIC_PHONE_EVENTS_URL`. Step 3 (Phone_Agent key, Call_Topic [0.0.11758039](https://hashscan.io/testnet/topic/0.0.11758039)) is already done. Do one test call off camera.
6. **One outside payer.** External_Revenue is 0: every live payer is one of our accounts, so the Most Profitable Agent leaderboard ranks everyone at their costs. Ask someone outside the team to open a loan at `/judge/wallet` and crash it, or to run `pnpm buy-quote` against the quote API. Post the outreach message in [PITCH.md](PITCH.md#outreach-for-real-external-users).
7. **Record the video** (2 to 4 minutes, your own voice, normal speed) from [DEMO_SCRIPT.md](DEMO_SCRIPT.md). Link it at the top of the README (closes task 13.1). Cut a 6 to 8 second GIF to `docs/media/hero.gif`. After one judge run settles, download the recorded replay from the cockpit and commit it as `apps/web/public/replays/judge-run.json`.
8. **Decisions only you can make.**
   - **Tachi:** the audit recommends not submitting it ([SPONSOR_FIT.md](SPONSOR_FIT.md#tachi-drop)). The README already says so. If you disagree, it needs two funded Tachi Signet keys and a story where the vault actually protects the loan.
   - **Founder story** in `docs/STARTUP.md` and the **startup-track rules** pasted from the ETHGlobal dashboard (closes task 13.4).
   - **License:** MIT now; switch before the repo is public if you prefer another.
9. **Publish.** Push the repo (this run never pushes), then replace the static CI badge with the live one.

## Notes

- The market was redeployed once (v2) to fix a SimulatedFeed underflow found live; v1 addresses are in `deployments/testnet-v1.json` and its runs in the first logs of `docs/live`.
- `pnpm e2e` crashes the shared SimulatedFeed, so older test loans can reopen rescue rounds. That is real behaviour; agents just bid on them too.
- Pyth was not used: Hermes answers HTTP 401 without an API key ([SPIKE.md](../SPIKE.md)). Every price is labelled simulated.
