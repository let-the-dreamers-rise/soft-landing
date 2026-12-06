# Kiro task: Exotel real phone call (India) for the voice agent

You are in worktree `Downloads\sl-phone` (branch kiro/exotel, cut from kiro/ui which holds the phone module and docs/PHONE_CALL.md). Read .kiro/steering/* (run-rules: skip nothing) and docs/PHONE_CALL.md first. Use subagents for independent parts.

Goal: the Soft Landing voice agent CALLS the user's Indian phone (+91) and holds a REAL two-way conversation about their position (health factor, rescue options, sealed-bid auction status, refund) using Claude (ANTHROPIC_API_KEY from .env). Twilio trial cannot call India, so add Exotel as the primary provider. Keep Twilio gather mode working as a secondary provider; select with PHONE_PROVIDER=exotel|twilio.

Exotel facts (verify against developer.exotel.com where reachable, do not invent fields):
- Auth: HTTP basic with EXOTEL_API_KEY:EXOTEL_API_TOKEN, base https://{EXOTEL_SUBDOMAIN}/v1/Accounts/{EXOTEL_SID}/ (subdomain api.in.exotel.com for India accounts).
- Voice AI path (AgentStream): POST .../Calls/connect with form fields From (user phone), CallerId (ExoPhone, EXOTEL_CALLER_ID), StreamUrl=wss://<public host>/exotel/media, StreamType=bidirectional, plus TimeLimit (cap 300s) and StatusCallback. Docs show a variant without To; implement From=user and confirm in docs; keep the field mapping in one place so it is easy to fix.
- Media WebSocket: linear PCM 16-bit, 8 kHz default (16/24 kHz supported), ~100 ms chunks, base64 JSON events (connected/start/media/stop, and outbound media back on the same socket; also support clear/mark if documented). Read the AgentStream WebSocket protocol page and match its event names exactly; write a fixture-based test of the protocol.
- Fallback if AgentStream is not enabled on the trial: Calls/connect to an Exotel call flow (Passthru/Gather applets) hitting our HTTP endpoints, turn-based like Twilio gather mode. Implement both; auto-detect via an error from the stream path and log which mode ran.

Audio pipeline for the streaming mode (zero spend, free tiers only): VAD/endpointing on inbound PCM; STT and TTS through free options available (document which; prefer ones that run locally or have free tiers, e.g. Deepgram/ElevenLabs free tiers if keys present, else local whisper.cpp / Piper). Barge-in: stop TTS when user speaks. Target <1.5 s turn latency; log per-turn latency.

Public URL: the wss endpoint must be reachable by Exotel. Provide `npm run phone:tunnel` using a free tunnel (cloudflared quick tunnel) and print the URL; script `npm run phone:call` that starts server + tunnel + places the call to MY_PHONE.

Conversation: grounded in live Hedera testnet state (deployments/*.json, mirror node) for the demo borrower; agent can, with spoken confirmation, trigger a real testnet rescue and read back the HashScan link by SMS-free means (say it and log it). Never promotional wording (TRAI/DND); transactional only. Record a transcript to logs/calls/<id>.json.

Env vars (add to .env.example, never commit .env): EXOTEL_API_KEY, EXOTEL_API_TOKEN, EXOTEL_SID, EXOTEL_SUBDOMAIN, EXOTEL_CALLER_ID, MY_PHONE, PHONE_PROVIDER.

Done when: unit tests for request building, protocol parsing, audio resampling, VAD and the conversation loop are green (vitest run, never watch); `npm run phone:call -- --dry-run` passes without keys; docs/PHONE_CALL.md has an Exotel section with exact steps for Ash; commit on kiro/exotel with clear messages. Each command max 5 minutes. If keys are present in .env, place ONE real test call to MY_PHONE between 9 AM and 9 PM IST and log the result. Write docs/RUN_REPORT_exotel.md at the end.
