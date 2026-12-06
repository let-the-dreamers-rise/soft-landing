# Needs Ash

One list, in the order to do it. Everything an AI run could do on Hedera testnet and Sepolia is done and linked in the README; what is left needs your accounts, your voice or your decisions. Testnet only, no money.

## Already done for you (Dec 6)

- `.env` has `EVM_PRIVATE_KEY` and `JUDGE_PRIVATE_KEY` (new ECDSA account [0.0.11756482](https://hashscan.io/testnet/account/0.0.11756482), about 248 HBAR left), the topic ids, `IDENTITY_REGISTRY_ADDRESS`, `HBAR_USD_MICROS=49365` (Coinbase spot on Dec 6, an estimate), the e2e borrower and delegate keys, the Phone_Agent key and `CALL_TOPIC_ID`. `.env.agents` has the agent keys. Both are gitignored; no key was printed or committed.
- Market v2, identity registry, five agents, ENS fleet, live rescue and liquidation, Fleet_Manager prune: see [RUN_REPORT.md](RUN_REPORT.md) and [docs/live](live).
- `apps/web/.env.local` has the public `NEXT_PUBLIC_*` ids, so `pnpm web` shows the live pool.

## To do

1. ~~Anthropic key~~ **Done Dec 6.** `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL=claude-sonnet-5-5` are in `.env`. A live `pnpm e2e` after that recorded three `llm` Decision_Records (settlement [tx](https://hashscan.io/testnet/transaction/0x33a4ae0acef853b955ec9242de9768a329b2d06810d955c9e7dd35b6edfe721f)).
2. ~~Top up the rescuers~~ **Done Dec 6:** 20 HBAR each with `services/scripts/topup-agents.ts`.
3. **Vercel (about 5 minutes).** The project `soft-landing` already exists and is linked (root `apps/web`, build command set, public `NEXT_PUBLIC_*` values set, deployment protection off). Two things are left, because they touch secrets and production:
   - In the Vercel dashboard, project soft-landing, Settings, Environment Variables (Production), add: `JUDGE_PRIVATE_KEY` = the value of `JUDGE_WEB_PRIVATE_KEY` in `.env` (a separate account, 0.0.11758334 with 100 HBAR, so it never collides with the services key), `OPERATOR_ID`, `OPERATOR_KEY`, `LEDGER_TOPIC_ID`, `JUDGE_DAILY_HBAR_BUDGET`, and optionally `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL`. Leave the phone variables out so judges' crashes don't ring your phone.
   - From `D:\Downloads\soft-landing` run `vercel deploy --prod`. Then put the URL in the README "Live cockpit" row and in `docs/SPONSOR_CHECKLIST.md`.
4. **Always-on services.** Run `pnpm services` (watcher, settler, five agents from ENS, x402 data desk, ledger, and the phone agent when Twilio is set) on a free always-on host, so judges' crashes get rescued at any time. It needs `.env` and `.env.agents`. Optionally `pnpm quote-api` with `QUOTE_AGENTS` set to the rescuer accounts from `deployments/agents-testnet.json` and `QUOTE_PUBLIC_URL`.
5. **Real phone call (the hero).** Twilio trial (India sign-up), keys and `cloudflared` are set up and a real call to your phone worked on Dec 6. The Claude reply fix (Sonnet, longer timeouts) is merged but not yet tried on a live call: do one test call off camera before recording. To ring yourself: start `pnpm --filter @soft-landing/services run phone`, start a `cloudflared` quick tunnel to port 8787 and put its URL in `PHONE_PUBLIC_URL`, then POST `{"loanId":"7","reason":"crash"}` to `localhost:8787/trigger` with `Authorization: Bearer <PHONE_TRIGGER_SECRET>`. The trial plays its own notice first; press any key. If a call goes unanswered, restart the phone service before the next one.
6. **One outside payer.** External_Revenue is 0: every live payer is one of our accounts, so the Most Profitable Agent leaderboard ranks everyone at their costs. Ask someone outside the team to open a loan at `/judge/wallet` and crash it, or to run `pnpm buy-quote` against the quote API. Post the outreach message in [PITCH.md](PITCH.md#outreach-for-real-external-users).
7. **Record the video** (2 to 4 minutes, your own voice, normal speed) from [DEMO_SCRIPT.md](DEMO_SCRIPT.md). Link it at the top of the README (closes task 13.1). Cut a 6 to 8 second GIF to `docs/media/hero.gif`. After one judge run settles, download the recorded replay from the cockpit and commit it as `apps/web/public/replays/judge-run.json`.
8. **Decisions only you can make.**
   - **Tachi:** the audit recommends not submitting it ([SPONSOR_FIT.md](SPONSOR_FIT.md#tachi-drop)). The README already says so. If you disagree, it needs two funded Tachi Signet keys and a story where the vault actually protects the loan.
   - **Founder story** in `docs/STARTUP.md` and the **startup-track rules** pasted from the ETHGlobal dashboard (closes task 13.4).
   - **License:** MIT now; switch before the repo is public if you prefer another.
9. **Publish.** Push the repo (this run never pushes), then replace the static CI badge with the live one.
10. **After the deadline:** laptop sleep was set to never for the overnight runs; the old settings are in `D:\Downloads\soft-landing-power-restore.txt` (not in the repo).

## Notes

- The market was redeployed once (v2) to fix a SimulatedFeed underflow found live; v1 addresses are in `deployments/testnet-v1.json` and its runs in the first logs of `docs/live`.
- `pnpm e2e` crashes the shared SimulatedFeed, so older test loans can reopen rescue rounds. That is real behaviour; agents just bid on them too.
- Pyth was not used: Hermes answers HTTP 401 without an API key ([SPIKE.md](../SPIKE.md)). Every price is labelled simulated.
