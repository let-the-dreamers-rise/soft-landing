# Needs Ash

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

## From the phone-call run (task 19, branch kiro/ui)

Full steps: `docs/PHONE_CALL.md`. Nothing here placed a real call or touched Twilio: every test uses fakes.

7. **Decision: Twilio trial limits (blocking for the "agent rings you" shot).** Twilio's trial docs (updated Dec 3, 2026) say trial accounts block `<ConversationRelay>` and call recording, and list only Twilio template URLs for trial outbound calls. So I built two modes on the same agent: `PHONE_MODE=gather` (default, `<Say>` + `<Gather>` speech turns, allowed on trial) and `PHONE_MODE=relay` (ConversationRelay, needs an upgraded account). What to do:
   - Run step 9 of `docs/PHONE_CALL.md` once. If the phone rings and the agent talks, you are done with the trial.
   - If Twilio refuses the outbound call, use the inbound version for the video (you call the agent and ask "how is my loan"), or upgrade. Upgrading needs a card and breaks the spend-nothing rule. The post-upgrade free units (75 call minutes, 30 ConversationRelay minutes, 75 recording minutes) would likely cover the demo, but that is your call, not mine.
8. **Twilio trial account:** sign up with your own Indian number (it becomes the verified number), copy Account SID, Auth Token and the trial number into `.env` (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `BORROWER_PHONE_NUMBER`). Check Geo permissions has India on. Don't add a card.
9. **Phone_Agent key and Call_Topic:** run `pnpm --filter @soft-landing/services phone:keygen` (set `PHONE_AGENT_PRIVATE_KEY` for the phone service and `PHONE_AGENT_ADDRESS` for the web server) and `phone:topic` (set `CALL_TOPIC_ID` and `NEXT_PUBLIC_CALL_TOPIC_ID`). Add the Call_Topic id to the README deployment table.
10. **Tunnel and trigger:** start `cloudflared tunnel --url http://localhost:8787`, put the URL in `PHONE_PUBLIC_URL` (phone service and web server) and `NEXT_PUBLIC_PHONE_EVENTS_URL`, pick a `PHONE_TRIGGER_SECRET` (same value on both), set `NEXT_PUBLIC_PHONE_CALLS=1`. The URL changes when the tunnel restarts, so run the cockpit locally (`pnpm web`) for the recording.
11. **Brain key:** `ANTHROPIC_API_KEY` is used first. If you'd rather keep Claude credits for the rescuers, leave it out of the phone service's env and set `GEMINI_API_KEY` from Google AI Studio (free tier, model `gemini-3.5-flash-lite`). With neither, the agent speaks the deterministic templates. Check one open question on a test call gets a natural answer.
12. **Inbound webhook:** point the trial number at `POST <PHONE_PUBLIC_URL>/twiml/inbound` (Try out Voice > Inbound > Custom). I could not see the Console, so confirm the Custom scenario takes a URL.
13. **Recording for the video:** in gather mode on the trial there is no Twilio recording. Film the phone on speaker. If you upgrade and use relay mode, the recording SID lands on the Call_Topic and the cockpit labels it.
14. **Refresh the fixtures with a real capture (optional):** run `pnpm phone` with `PHONE_CAPTURE_DIR=services/test/phone/fixtures/captured` for one relay-mode call. Frames are saved with numbers masked; replace the documented-shape fixtures with them.
15. **Merge note:** this branch adds `docs/DEMO_SCRIPT.md` (based on main's, with the real phone call as the hero) and changes `services/package.json`. Both will conflict with main on merge; keep main's other scripts and dependencies and add the `phone` scripts, `ws` and the dev dependencies from here.
