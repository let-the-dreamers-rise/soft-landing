# Run report: real phone call (task 19, branch kiro/ui)

Date: Dec 6, 2026. Spec: Requirement 27 and task 19 in `.kiro/specs/soft-landing`. Nothing was pushed. No real call was placed and no Twilio, Hedera, Anthropic or Gemini request was made: there are no credentials in this worktree, and every test uses fakes.

## The finding that changes the plan

Twilio's trial docs ([trial account](https://www.twilio.com/docs/usage/trials), updated Dec 3, 2026; [Try out Voice](https://www.twilio.com/docs/usage/trials/try-out-voice)) say trial accounts:

- block `<ConversationRelay>`, `<Stream>`, `<Record>` and `<Start><Recording>`;
- list only Twilio template URLs as the `Url` for trial outbound calls through the API;
- call only verified numbers, only within the sign-up country, from a shared trial number, with 75 free minutes, a 10-minute call limit and 10 webhook hops per call.

So ConversationRelay and Twilio call recording cannot run on a trial, and the outbound call may be refused. I built both paths on one agent:

- `PHONE_MODE=gather` (default): `<Say>` + `<Gather input="speech">` turns, allowed on trial. Twilio still does speech-to-text and text-to-speech.
- `PHONE_MODE=relay`: ConversationRelay over a WebSocket, as specified, for an upgraded account.

Upgrading needs a card, which breaks the spend-nothing rule, so I left that decision to Ash (`docs/NEEDS_ASH.md` item 7). If the trial refuses the outbound call, the inbound call ("how is my loan") is the fallback for the video.

## What was built

| Sub-task | Result | Commit |
|---|---|---|
| Spec | Requirement 27 (21 criteria), glossary terms, design section with the call sequence, task 19 with 10 sub-tasks | `359e660` |
| 19.1 | Conversation state machine, templates, format, number guard, pool reader and live executor moved to `@soft-landing/core/voice/*`; web files re-export them, so the browser and the phone run the same code. Grammar: "accept the best rescue/bid", "how is my loan", "what is my health factor" | `6027f47` |
| 19.2 | `call` HCS message (Call_Event) with a validator that rejects anything that looks like a phone number | `8f35b91` |
| 19.3 | Config with named errors and a testnet-only RPC check; X-Twilio-Signature validation (webhooks and WebSocket handshake, timing-safe); escaped TwiML | `3f32e28` |
| 19.4 | Phone_Brain: Claude, then Gemini (`gemini-3.5-flash-lite`, free tier), then templates. 2 s timeout, number guard, command-word guard, action-claim guard, untrusted-question framing, cost to the Agent_Ledger | `fad6fd1` |
| 19.5 | `CallSession`: opening ("about to be liquidated", HF, round), questions, read-back and confirm, "top up" then "how much", executor, refusal over the voice limit, live round notices, goodbye, Call_Events | `9ed1673` |
| 19.6 | fast-check property over 3,000 random transcript and loan-state sequences: every execute was read back, confirmed and guard-approved, and within both limits (the test also checks it really hits the execute and wallet paths) | `28cab4b` |
| 19.7 | Twilio REST dialer (status and recording callbacks), scheduler (one call per round, one active call, hourly cap, crash-then-Mayday dedupe), Mayday watch for loans whose delegate is the Phone_Agent | `a3deef3` |
| 19.8 | `pnpm phone`: signed webhooks, signed `/relay` WebSocket, `/trigger` (bearer), SSE `/events`, `/calls/recent`, `/healthz`, inbound only from the Verified_Number, frame capture with masked numbers; live Hedera wiring; `phone:keygen`, `phone:topic`. Then gather mode | `8200ddc`, `e370bd9`, `e4def40` |
| 19.9 | Judge mode "Get a test loan (agent calls my phone)": the mandate names the Phone_Agent, no key reaches the browser, and the crash rings the phone. Cockpit **Phone call** panel: status, duration, transcript, intents, HashScan tx links, HCS links, recording label, from the Call_Topic and the SSE stream. The browser call screen stays quiet on phone loans | `2767c3b`, `1d78aea` |
| 19.10 | `docs/PHONE_CALL.md`, `.env.example`, `docs/NEEDS_ASH.md` items 7 to 15, `docs/DEMO_SCRIPT.md` (hero is the phone ringing and the live conversation), this report | `a1b5f75`, `6631dd2` |

## Tests (all green)

| Suite | Result |
|---|---|
| `packages/core` (vitest + fast-check) | 187 passed, 1 skipped (live drand test, needs network) |
| `services` (vitest + fast-check) | 79 passed: Twilio signatures vs the official `twilio` package, TwiML vs its builder, config, brain, dialer, scheduler, Mayday, session, property test, relay server with a real `ws` client, gather mode over HTTP |
| `apps/web` (vitest) | 165 passed |
| `apps/web` Playwright, 360 px and 1440 px | 16 passed, including the new phone-loan transcript test; screenshots checked at both widths |
| `apps/web` `next build`, `tsc`, `eslint` | clean |

`pnpm test` at the root also runs `forge test` in `contracts/`, which fails with "Stack too deep". This branch did not change `contracts/` (`git diff 50345fb HEAD -- contracts` is empty); the contracts work lives in other branches.

One test helper changed: the Playwright overlap check now measures only the visible part of each element, so lines scrolled out of the transcript's scroll box no longer count as overlapping the header.

## Not verified (needs Ash and real credentials)

- A real call on a Twilio trial, in either mode, and whether the trial accepts our outbound `Url`.
- Whether the trial's inbound "Custom" scenario takes a webhook URL.
- Real Claude and Gemini replies on a call, and their latency inside 2.5 s.
- HCS Call_Topic creation and real Call_Events on HashScan.
- The full hero with the services process (watcher, rescuers, settler) from the other branches.

## Honest limits

- Gather mode says round news at the borrower's next turn, has barge-in only during the agent's sentence, and ends politely after 9 turns (trial hop limit).
- No Twilio recording on the trial. Film the phone on speaker.
- Transcripts go to a public testnet HCS topic with numbers masked. A production version would encrypt or hash them.
- The relay fixtures follow the documented message shapes. `PHONE_CAPTURE_DIR` records real frames to replace them.
- The tunnel URL changes on restart. For the recording, run the cockpit locally.
