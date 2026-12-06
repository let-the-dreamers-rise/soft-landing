# Addendum (Ash, Dec 6): provider order is Vonage first, then Telnyx, then Exotel, then Twilio gather

Keep everything already built for Exotel. Make the phone module provider-agnostic (one interface: placeCall, media socket adapter, hangup) and add:

1. Vonage (PHONE_PROVIDER=vonage, default). Voice API with an Application (JWT from private key, created via API with VONAGE_API_KEY/VONAGE_API_SECRET if VONAGE_APPLICATION_ID is missing). Outbound call to MY_PHONE (the Vonage signup number; trial accounts may only call it, caller ID per Vonage trial docs). NCCO `connect` to a `websocket` endpoint, content-type audio/l16;rate=16000, bidirectional: inbound binary 640-byte frames (20 ms), send audio back as binary frames on the same socket. Read developer.vonage.com Voice API websockets docs and match exactly.
2. Telnyx (PHONE_PROVIDER=telnyx). Call Control: POST /v2/calls with stream_url + stream_track both_tracks + bidirectional streaming (read developers.telnyx.com media streaming docs; match event names and codec exactly). Trial calls only the verified number; note the Telnyx disclaimer prefix.

Same conversation loop, VAD, STT/TTS, barge-in, transcripts, latency logs for every provider. Fixture tests for each provider's request building and socket protocol. Update .env.example (VONAGE_API_KEY, VONAGE_API_SECRET, VONAGE_APPLICATION_ID, VONAGE_PRIVATE_KEY_PATH, TELNYX_API_KEY, TELNYX_CONNECTION_ID, TELNYX_FROM) and docs/PHONE_CALL.md with exact steps for Ash. If VONAGE keys are present, place ONE real test call to MY_PHONE (9 AM to 9 PM IST) and log the result in docs/RUN_REPORT_exotel.md. Never commit .env or private keys.


## Update (Dec 6, 10:58 IST): proven path first
An Indian developer (github.com/gojosatorou999/aicte-call) made a real ~2 min AI call to a +91 phone on a Twilio TRIAL using Gather mode (Gather speech + Polly en-IN Say). Trial blocks Stream/ConversationRelay and status callbacks/recording, and sends unsigned webhooks. So: make Twilio gather mode bulletproof as the guaranteed demo path (no StatusCallback/Record params on trial, tolerate unsigned webhooks when TWILIO_TRIAL=1, Polly.Kajal-Neural or en-IN neural voice, speechTimeout auto, Claude replies short, hints for DeFi words). Vonage websocket streaming is the upgrade path. Exotel/Telnyx remain fallbacks.


## Final order after deep research (Dec 6, 11:15 IST)
1. Twilio trial signed up in India (trial calls limited to signup country; India supported; signup number auto-verified). Gather mode only: place calls with only To, From, Url (no StatusCallback/Record/MachineDetection), accept unsigned webhooks when TWILIO_TRIAL=1, From must be the non-Indian Twilio number, handle the trial preamble ("press any key") before the agent speaks, keep under 10 minutes and few redirects.
2. Exotel AgentStream bidirectional (7-day trial, whitelisted numbers; AgentStream must be enabled by Exotel support). Note: in Calls/connect the destination goes in From.
3. Vonage websocket. 4. Telnyx.


## Live result + fixes (Dec 6, 12:10 IST)
FIRST REAL CALL WORKED on the India Twilio trial (gather mode, Polly.Kajal-Neural). Log: logs/phone.out, Call_Topic 0.0.11757987. Fixes needed:
1. Brain: add OpenRouter as a brain option (OPENROUTER_API_KEY, OPENROUTER_MODEL default anthropic/claude-haiku-4.5 or the fastest Claude on OpenRouter; OpenAI-compatible chat completions), order: ANTHROPIC > OPENROUTER > GEMINI > templates. Zero cash spend: never require a paid Anthropic key.
2. Intent parser too strict: "What happened if I do nothing?" fell to unknown. Add fuzzy/phonetic matching (ASR errors: happened/happens, bits/bids, land eat/land it) and let the brain classify intent when templates miss, still never letting the LLM decide amounts or execution. Add tests with real ASR transcripts.
3. Demo flow: a script `pnpm phone:demo` that crashes the demo loan on the SimulatedFeed (testnet), waits until a rescue round is open with sealed bids, then triggers the call, so the call has bids to talk about and "land it" works.
Do NOT kill or restart the running phone service (logs/phone.out) or cloudflared; Claude restarts them.

4. Speech recognition accuracy (Ash: "it wasn't able to understand what I'm speaking"): Gather with language="en-IN", speechModel set to the best model Twilio documents for Gather (check twilio.com/docs/voice/twiml/gather speechModel values incl. any Deepgram/Google enhanced options; verify each works on trial), enhanced where allowed, hints="bids,land it,top up,health factor,rescue,liquidation,confirm,cancel,refund,auction" plus rescuer ENS names, speechTimeout="auto", profanityFilter off. Log Confidence per turn; when confidence is low, read back what was heard ("Did you say ...?").
