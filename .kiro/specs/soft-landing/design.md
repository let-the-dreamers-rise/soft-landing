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
| Voice | Web Speech API, deterministic grammar parser, LLM (Groq or Gemini free tier) for phrasing only | A misheard word or LLM output can never set a fund-moving amount. |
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
    LLM[/api/llm<br/>Groq or Gemini, 4 s timeout/]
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
  V->