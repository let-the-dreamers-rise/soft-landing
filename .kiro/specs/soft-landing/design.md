# Design Document: Soft Landing

## Overview

Soft Landing is a loan-rescue market on Hedera testnet. A `LendingPool` contract holds tBTC collateral and lends tUSD. When a loan's Health_Factor (HF) drops below the Rescue_Threshold (1.05) but stays at or above 1, anyone can open a 30-second Rescue_Round. Rescuer_Agents post tlock-sealed bids (drand quicknet) to an HCS Bid_Topic and a keccak256 commitment to the pool. After the round ends, anyone can fetch the drand beacon, decrypt, and reveal. The pool picks the lowest fee within the borrower's mandate, and the rescue settles on borrower consent (voice "land it" via the Agent_Delegate) or by auto-accept. If HF falls below 1, a sealed Liquidation_Auction runs with the same sealing rules, and the unused part of Max_Bonus is refunded to the borrower.

The hero flow is a phone call: Mayday rings the borrower's phone, a voice agent answers questions from live data, and the cockpit shows the altimeter, ciphertext arriving, decryption at zero, and a "Saved: $X" counter with a HashScan link.

### Key design decisions

| Decision | Choice | Rationale |
|---|---|---|
| Chain | Solidity + Foundry on Hedera testnet EVM, JSON-RPC relay `https://testnet.hashio.io/api`, chain id 296 | Steering. Standard EVM tooling. |
| Collateral and loan tokens | ERC-20 `tBTC` (collateral) and `tUSD` (Test_Stablecoin), 18 decimals | Justified deviation from the glossary's "HBAR or HTS token": native HBAR uses tinybars (8 decimals) in `msg.value` with relay-side weibar conversion, and HTS tokens need association. Plain ERC-20s remove both quirks. Documented in the README. |
| Price | `SimulatedFeed` is the default behind `IPriceFeed`; `PythAdapter` is optional | Pyth Hermes requires an API key since Aug 26, 2026 (paid after a trial). The adapter ships only if a free key works in the spike. Every simulated price is labelled. |
| Crash simulation | Time-based linear interpolation by `block.timestamp`, then hold | One owner transaction starts a crash. No price-push loop needed. Deterministic and testable. |
| Sealing | tlock-js + drand quicknet, target round from end time | Steering. Nobody can decrypt early, including the borrower's agent. |
| Bid transport | HCS topic via `@hiero-ledger/sdk`, read via mirror node REST polled about every 1 s | Consensus timestamps fix order; public data enables permissionless reveal. |
| On-chain integrity | keccak256 commitment per bidder per round, permissionless reveal | The contract cannot verify tlock decryption, so commitments stop a dishonest settler from hiding or altering bids. |
| Math | WAD (1e18) fixed point; fees and bonuses in bps | Standard, auditable, fuzzable. |
| Voice | Web Speech API, deterministic grammar parser, LLM (Claude, Anthropic Messages API) for phrasing only | A misheard word or LLM output can never set a fund-moving amount. |
| UI | Next.js App Router on Vercel free tier, viem reads via hashio, Fontshare Clash Display + Satoshi, Framer Motion / CSS transforms | Steering; transform/opacity-only animation for 60 fps. |
| Agents | `@hashgraph/hedera-agent-kit` V4, custom tools extending `BaseTool` from `@hashgraph/hedera-agent-kit/plugins` | Steering. |
| x402 | `@x402/hedera` with Blocky402 testnet facilitator `https://api.testnet.blocky402.com` | Steering (P3). |

### Defaults

| Parameter | Value |
|---|---|
| Liquidation threshold LT | 0.80 (WAD 0.8e18) |
| Max_Bonus | 1000 bps (10%) |
| Minimum opening HF | 1.20 |
| Rescue_Threshold | 1.05 |
| Rescue_Round duration | 30 s |
| Reveal_Window | 60 s |
| Consent_Window | 30 s |
| Max bids per round | 16 |
| Pyth staleness limit | 60 s |
| Constructor check | `LT × (1 + Max_Bonus) < 1` (0.8 × 1.1 = 0.88) |

## Architecture

### Monorepo layout

```
soft-landing/
├── contracts/            Foundry project
│   ├── src/              LendingPool.sol, SimulatedFeed.sol, PythAdapter.sol, IPriceFeed.sol, TestToken.sol, lib/HFMath.sol, lib/BidCodec.sol, lib/Drand.sol
│   ├── test/             unit, fuzz, invariant tests
│   └── script/           Deploy.s.sol (hashio, chain 296)
├── packages/core/        shared TypeScript (no I/O except the clients)
│   ├── bidCodec.ts       encode/decode Bid_Payload, commitment
│   ├── seal.ts           tlock seal/unseal, drand round math, fixture ChainClient
│   ├── intent.ts         Intent_Parser and Intent_Printer
│   ├── mandateGuard.ts   pre-flight mandate checks
│   ├── hfMath.ts         HF, rescue repay, liquidation split, savings (bigint WAD)
│   ├── hcs.ts            HCS submit (hiero SDK) + mirror-node poller + chunk reassembly
│   └── pool.ts           viem ABI + typed read/write helpers
├── services/             one Node process
│   ├── watcher.ts        open rounds, publish Mayday
│   ├── settler.ts        decrypt, reveal, finalize, auto-settle, backstop
│   └── agents/           rescuers (3), liquidators (2), Agent Kit tools, ledger
└── apps/web/             Next.js App Router
    ├── app
/            cockpit (/), call screen overlay, judge (/judge), replay (/crash), leaderboard
    └── app/api/          /api/llm (server-side key), /api/judge (project testnet key)
```

The services process needs an always-on host because it polls the mirror node and signs transactions. For the demo it runs locally (`pnpm services`). A free always-on host is optional and documented in the README. Any account can run its own settler; the contract does not trust ours.

### System diagram

```mermaid
flowchart LR
  subgraph Browser["apps/web (phone / desktop)"]
    UI[Cockpit_UI<br/>Altimeter, bid feed, Saved_Counter]
    Call[Call_Screen + Voice_Agent<br/>Web Speech API]
    Peek[Browser tlock decrypt]
    Guard[Intent_Parser + Mandate_Guard]
  end
  subgraph Vercel["Vercel functions"]
    LLM[/api/llm<br/>Claude, 4 s timeout/]
    Judge[/api/judge<br/>project testnet key/]
  end
  subgraph Services["services (one Node process)"]
    W[Watcher]
    S[Settler]
    R[Rescuer_Agents x3<br/>Agent Kit V4]
    L[Liquidator_Agents x2<br/>Agent Kit V4]
  end
  subgraph Hedera["Hedera testnet"]
    Pool[(LendingPool)]
    Feed[(SimulatedFeed / PythAdapter)]
    Topic[[Bid_Topic HCS]]
    Ledger[[Agent_Ledger HCS]]
    Mirror[Mirror node REST]
  end
  Drand[drand quicknet]
  X402[Blocky402 facilitator]

  W -- openRescueRound / openLiquidation --> Pool
  W -- Mayday msg --> Topic
  R & L -- sealed bid --> Topic
  R & L -- commit --> Pool
  R & L -- P&L --> Ledger
  R & L -. paid data .-> X402
  S -- beacon --> Drand
  S -- reveal / finalize / settle --> Pool
  Topic --> Mirror
  Ledger --> Mirror
  Mirror --> UI & W & S & R & L
  Pool -- viem reads via hashio --> UI
  Feed --> Pool
  Drand --> Peek
  Call --> Guard -- delegate tx --> Pool
  Call --> LLM
  UI --> Judge -- create loan / crash --> Pool & Feed
```

### End-to-end rescue sequence

```mermaid
sequenceDiagram
  participant F as SimulatedFeed
  participant W as Watcher
  participant P as LendingPool
  participant T as Bid_Topic
  participant A as Rescuer_Agent
  participant S as Settler
  participant D as drand
  participant V as Voice_Agent (phone)
  F->>P: price falls (time-interpolated)
  W->>P: healthFactor(loan) < 1.05
  W->>P: openRescueRound(loanId)
  W->>T: Mayday {roundId, loanId, endTime, drandRound}
  T-->>V: mirror poll, ring Call_Screen (≤3 s)
  T-->>A: mirror poll
  A->>A: strategy decides fee
  A->>P: tUSD.approve(pool, repayMax)
  A->>T: sealed bid (tlock ciphertext)
  A->>P: commit(roundId, keccak(payload))
  Note over P: endTime reached
  S->>D: fetch beacon(drandRound)
  S->>T: read sealed bids
  S->>P: reveal(roundId, bidder, bps, salt) each
  Note over P: revealEnd reached
  S->>P: finalize(roundId)
  V->>V: "land it" → read-back → "confirm"
  V->>P: accept(roundId) as Agent_Delegate
```

## Phone call (Requirement 27, task 19)

The hero moment is a real phone ringing. Twilio Programmable Voice places the call and ConversationRelay does speech-to-text and text-to-speech. Our Phone_Call_Service does the thinking with exactly the code the Call_Screen uses.

### Components

| Module | Responsibility |
|---|---|
| `packages/core/src/voice/*` | The conversation state machine, reply templates, number formatting, number guard, pool reader and live executor, moved from `apps/web/src/lib` so the browser and the phone share one implementation. The web files re-export them. |
| `services/src/phone/config.ts` | Reads and validates env: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, BORROWER_PHONE_NUMBER, PHONE_PUBLIC_URL, PHONE_AGENT_PRIVATE_KEY, PHONE_TRIGGER_SECRET, pool and topic ids. |
| `twilioSignature.ts` | X-Twilio-Signature: HMAC-SHA1 over the public URL plus sorted POST params, base64, constant-time compare. Also used for the WebSocket handshake. |
| `twiml.ts` | XML-escaped TwiML builders: outbound/inbound `<Connect><ConversationRelay>`, the "not your line" reply. |
| `relayProtocol.ts` | Parses ConversationRelay messages (setup, prompt, interrupt, dtmf, error) and builds outbound `text` and `end` messages. Unknown or malformed messages are dropped. |
| `callSession.ts` | One call: queues prompts, reads a fresh LoanSnapshot, runs `step()`, the "top up how much" follow-up, the Phone_Brain, the executor; announces round changes during the call; emits Call_Events. |
| `brain.ts` | Phone_Brain: Anthropic Messages API, then Gemini `generateContent`, then templates. 2 s timeout, number guard, command-word guard, cost to the Agent_Ledger. |
| `dialer.ts` | Twilio REST `Calls.json` with `Record=true`, status and recording callbacks; per-round dedupe, one active call, hourly cap. |
| `callLog.ts` | Serialised HCS submits of Call_Events to the Call_Topic plus an in-process event bus for the SSE stream. |
| `server.ts` | `node:http` + `ws`: `/twiml/outbound`, `/twiml/inbound`, `/twilio/status`, `/twilio/recording`, `/trigger` (bearer secret), `/events` (SSE), `/healthz`, WebSocket `/relay`. |
| `maydayWatch.ts` | Polls the Bid_Topic on the mirror node and dials on a Mayday for a Loan whose delegate is the Phone_Agent. |

### Who signs

The Phone_Agent has its own key (PHONE_AGENT_PRIVATE_KEY). Judge_Mode can open a Loan whose Rescue_Mandate names the Phone_Agent's address as Agent_Delegate (`{ action: 'create', phone: true }` when the web server has PHONE_AGENT_ADDRESS). The Mandate_Guard checks `sender == delegate` exactly as on the Call_Screen, and the pool checks the per-command limit and reserve again on chain. Anything over the voice limit is refused on the call and left for the Borrower's wallet in the Cockpit_UI. The Phone_Agent key never signs for any other loan, and the Borrower key never sits on the phone server.

### Call flow

```mermaid
sequenceDiagram
  participant J as Judge_Mode (/api/judge)
  participant P as Phone_Call_Service
  participant T as Twilio
  participant B as Borrower's phone
  participant H as Hedera testnet
  J->>H: startCrash
  J->>P: POST /trigger {loanId} (bearer secret)
  P->>T: Calls.json To=Verified_Number Record=true
  T->>B: ring (trial announcement first)
  T->>P: POST /twiml/outbound (signed)
  P-->>T: <Connect><ConversationRelay url=wss://…/relay>
  T->>P: WebSocket /relay (signed handshake), setup
  P->>H: read loan, round, bids
  P-->>T: text "Your loan is about to be liquidated…"
  B->>T: "land it"
  T->>P: prompt "Land it."
  P-->>T: read-back "Land it and accept the rescue. Say confirm to proceed."
  B->>T: "confirm"
  P->>H: Mandate_Guard on fresh read, accept(roundId) as Agent_Delegate
  P-->>T: "Landed… health factor is now 1.25"
  P->>H: Call_Events to Call_Topic (HCS)
```

### Latency budget (reply within 2.5 s)

ConversationRelay STT end-of-speech, then a pool read (about 300 to 700 ms on hashio), then the template is ready at once. Only open questions and the risk and do-nothing answers go to the Phone_Brain, with a 2 s timeout. Read-backs, refusals, confirmations and the countdown are always templates, as on the Call_Screen.

### Trial mode (found during the build)

Twilio's trial docs (Dec 2026) block `<ConversationRelay>`, `<Stream>` and recording on trial accounts and cap a call at 10 webhook hops. `gather.ts` therefore drives the same `CallSession` over `<Say>` + `<Gather input="speech">`: each Gather result becomes a `prompt` message and every `text` the session sends becomes a `<Say>` in the next response. `PHONE_MODE=gather` is the default; `relay` is for upgraded accounts. Recording is on by default only in relay mode.

### Trust and limits

- Twilio sees the audio and the transcript. Transcripts are posted to a public testnet HCS topic, with phone numbers masked to the last 4 digits. This is a demo choice; a production version would hash or encrypt transcripts.
- A trial account can only call Verified_Numbers and plays a trial announcement first. The free tunnel URL changes on every restart, so PHONE_PUBLIC_URL is set at start-up.
- Vercel cannot hold WebSockets, so the Phone_Call_Service runs locally behind the tunnel for the demo.

### Testing

- fast-check: for any sequence of transcripts and snapshots, no execute effect without read-back, confirm and guard approval; nothing over the mandate ever executes.
- Recorded ConversationRelay messages (setup, prompt, interrupt, error) drive a real `ws` client against the server with a fake dialer, fake chain and fake HCS.
- TwiML snapshots and signature vectors checked against the official `twilio` package. No real calls in tests.
