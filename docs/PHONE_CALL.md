# Phone call: setup for Ash

The hero moment: your real phone rings when your loan's rescue round opens (or when you crash a judge loan), and you talk to your agent. Twilio Programmable Voice carries the call and does speech-to-text and text-to-speech. `pnpm phone` (in `services/src/phone`) does the thinking with the same Intent_Parser, read-back, confirm and Mandate_Guard as the browser call screen. Every call event goes to an HCS Call_Topic and shows live in the cockpit's **Phone call** panel.

Hedera testnet only. Twilio trial only. Buy nothing, add no card.

## Read this first: what a Twilio trial allows (checked Dec 6, 2026)

Twilio changed its trial in 2026. From [Twilio trial account](https://www.twilio.com/docs/usage/trials) and [Try out Twilio Voice](https://www.twilio.com/docs/usage/trials/try-out-voice):

- No credit card. 75 free voice minutes. The trial expires after 30 days.
- Calls go only to **verified numbers** (up to 5; the number you sign up with is verified automatically) and only **within your sign-up country**. Sign up with your Indian number, so India is your country.
- Calls use a **shared Twilio trial number**; you don't buy or pick one.
- A trial announcement plays before your code runs, and you press a key to continue. On camera, this costs about 8 seconds.
- Custom TwiML works, but `<ConversationRelay>`, `<Stream>`, `<Record>` and `<Start><Recording>` are **blocked** on trial. Per-call limit 10 minutes, at most 10 webhook hops per call, 5 s to answer each webhook.
- The docs also list the Calls API parameters a trial may set (`to`, a Twilio template URL, `statusCallback`). So an outbound call that points at our own webhook **may be refused** on a trial. Step 9 below tests it.

The service handles this with two modes:

| `PHONE_MODE` | How it talks | Works on trial | Recording |
|---|---|---|---|
| `gather` (default) | `<Say>` + `<Gather input="speech">` turns. One reply per turn, up to 9 turns per call | Yes | No (trial strips it) |
| `relay` | `<Connect><ConversationRelay>` over a WebSocket. Streaming, barge-in, no turn limit | No (Twilio says "not available on trial accounts") | Yes (`Record=true`) |

Both modes run the same `CallSession`, so the safety rules are identical. Everything is tested without real calls.

## Steps

### 1. Twilio trial account (no card)

1. Sign up at <https://www.twilio.com/try-twilio> with your email and **your own Indian mobile number**. That number becomes your first verified number.
2. Do not click **Upgrade**. Do not add a card.
3. In the Console home, copy the **Account SID** (starts with `AC`) and **Auth Token**.

### 2. Voice trial and your numbers

1. Console: **Communications > Voice > Overview > Try out Voice**.
2. Make one test call to yourself with a Twilio template. This confirms India calling works on your account and shows the **trial number** the call came from. Copy it in E.164 form, for example `+1…` or `+91…`.
3. **Verified numbers:** your sign-up number is already verified. To add another, use the verification flow on that page.
4. **Geo permissions:** Console search "Geo permissions" (Voice > Settings > Geo permissions). Make sure **India** is enabled. Calls are restricted to your sign-up country on trial anyway.
5. Optional, only for relay mode later: **Voice > Settings > Privacy & Security**, accept the Predictive and Generative AI/ML Features Addendum (needed for ConversationRelay).

### 3. Hedera testnet pieces

From the repo root, with `.env` filled for the rest of the project (`OPERATOR_ID`, `OPERATOR_KEY`, pool and feed addresses, `BID_TOPIC_ID`):

```powershell
pnpm install
pnpm --filter @soft-landing/core build
pnpm --filter @soft-landing/services phone:keygen    # prints PHONE_AGENT_PRIVATE_KEY and PHONE_AGENT_ADDRESS
pnpm --filter @soft-landing/services phone:topic     # creates the Call_Topic, prints CALL_TOPIC_ID
```

The Phone_Agent key only ever signs as the Agent_Delegate of loans that name its address, within the on-chain mandate. Judge mode sends it 3 testnet HBAR for gas with each phone loan.

### 4. Free tunnel

Twilio must reach your laptop over https. Vercel cannot hold WebSockets, so the phone service runs locally.

Cloudflare quick tunnel (no account):

```powershell
winget install --id Cloudflare.cloudflared
cloudflared tunnel --url http://localhost:8787
```

It prints `https://<random>.trycloudflare.com`. Or ngrok free (free account and authtoken): `ngrok http 8787`.

The URL changes every time the tunnel restarts. Update `PHONE_PUBLIC_URL` (and the two web values in step 7) when it does.

### 5. `.env`

```dotenv
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_PHONE_NUMBER=+...           # the trial number from step 2
BORROWER_PHONE_NUMBER=+91...       # your verified number
PHONE_PUBLIC_URL=https://<random>.trycloudflare.com
PHONE_MODE=gather
PHONE_AGENT_PRIVATE_KEY=0x...
PHONE_AGENT_ADDRESS=0x...
PHONE_TRIGGER_SECRET=<any 24+ random characters>
CALL_TOPIC_ID=0.0....
# Brain: Claude if set, else Gemini free tier, else templates
ANTHROPIC_API_KEY=
GEMINI_API_KEY=                    # https://aistudio.google.com/apikey (free tier)
```

### 6. Run it

```powershell
pnpm phone
```

The banner shows the mode, the brain, the Call_Topic and the URLs. `GET <PHONE_PUBLIC_URL>/healthz` should answer `{"ok":true,...}`. Every Twilio webhook and the WebSocket handshake must carry a valid `X-Twilio-Signature`, so a request from anyone else gets 403.

### 7. Cockpit

Locally (`pnpm web`) or in Vercel, set:

```dotenv
PHONE_AGENT_ADDRESS=0x...                      # server: judge phone loans
PHONE_PUBLIC_URL=https://<random>.trycloudflare.com   # server: crash rings the phone
PHONE_TRIGGER_SECRET=<same as above>           # server
NEXT_PUBLIC_PHONE_CALLS=1
NEXT_PUBLIC_CALL_TOPIC_ID=0.0....
NEXT_PUBLIC_PHONE_EVENTS_URL=https://<random>.trycloudflare.com   # optional: transcript a few seconds before HCS
```

For the demo, run the cockpit locally with `pnpm web`, so a tunnel restart doesn't need a Vercel redeploy.

### 8. Inbound: "how is my loan"

Point the trial number's voice webhook at `POST <PHONE_PUBLIC_URL>/twiml/inbound`. On the trial, look for it under **Try out Voice > Inbound > Custom** (choose your verified number as From). I could not open the Console from here, so check that the Custom scenario takes a webhook URL; if it only offers templates, inbound needs an upgraded account. Then call the trial number from your phone and ask "How is my loan?". Calls from any other number hear "This line only serves the registered borrower" and get no loan data.

### 9. Trigger the call

1. Start the services process (watcher, rescuers, settler) so a rescue round opens and bids land.
2. Cockpit: **Get a test loan (agent calls my phone)**, then **Crash my loan (simulation)**.
3. The crash posts to `/trigger`, and the phone service calls `BORROWER_PHONE_NUMBER`. A Mayday on the Bid_Topic for any loan whose delegate is the Phone_Agent also rings (one call per round, one call at a time, at most 6 per hour).
4. The trial announcement plays. Press any key. The agent says your loan is about to be liquidated, with the health factor and the round.
5. Say "what are the bids", then "land it" when it tells you the winner, then "confirm". Try "top up", then "0.05", then "confirm". Try "top up 1" to hear the refusal: over the voice limit, nothing sent, sign with your wallet in the cockpit.

**If the phone does not ring at step 3:** the `pnpm phone` log shows the Twilio error. If it says the trial cannot use that Url, the trial blocks custom outbound TwiML. Then either use the inbound flow (you call the agent, step 8) for the video, or decide to upgrade (see `docs/NEEDS_ASH.md`; that needs a card, which breaks the spend-nothing rule, so it is your call).

## Commands it understands

Same grammar as the call screen, plus phone phrasings. Every fund-moving command is read back and needs "confirm"; anything else cancels.

| Say | Does |
|---|---|
| "How is my loan?", "What's my health factor?", "Why is my loan in danger?" | Price, HF, the drop that liquidates |
| "What are the bids?" | Sealed count and seconds left, or the winner after the reveal |
| "What happens if I do nothing?" | Loss at the 10 % bonus and the fallback refund, both estimates |
| "Land it", "Accept the best rescue" | Read-back, then `accept(roundId)` as Agent_Delegate on confirm |
| "Top up 0.05 tBTC", or "Top up" then "0.05" | Read-back, then `topUp` within the per-command limit and reserve |
| "Confirm" / "Cancel" | Runs or cancels the read-back |
| Anything else | The brain answers from live loan facts only, or "I didn't catch that" |
| "Bye" | Hangs up |

## What is recorded where

- **HCS Call_Topic:** placed, ringing, answered, each utterance heard (with its Intent), each reply said, each action with its transaction hash, each refusal with its reason, recording ready, ended. Phone numbers appear only as "ending 1234"; the codec rejects anything that looks like a full number. Transcripts are public testnet data.
- **Twilio call recording:** relay mode only (`Record=true`), and only on an upgraded account. The recording SID lands on the Call_Topic and the cockpit labels the call "Recorded with Twilio call recording". On the trial, record the video with the phone on speaker next to the screen.
- **Agent_Ledger:** each Claude or Gemini call's token cost (Gemini free tier logs 0).

## Trust and limits

- Twilio hears the call and sees the transcript. The LLM sees loan facts and your question, never keys. The LLM never decides an Intent, an amount or whether anything runs.
- The tunnel URL is public; signatures stop forged webhooks, and `/trigger` needs the bearer secret.
- Gather mode has no barge-in except during the agent's sentence, says round notices at your next turn, and allows about 9 turns per call on the trial.
