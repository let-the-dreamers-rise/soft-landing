# Why projects won at recent ETHGlobal agent and finance hackathons

Research date: 2026-11-27. Goal: pick a winning idea for ETHGlobal **Agentic Markets** (Dec 3-10 2026). Partner prizes: Hedera $15K, Uniswap Foundation $5K, ENS $5K, Tachi $1.75K. Judging criteria: Technicality, Originality, Practicality, Usability, WOW factor.

## Sources and method

- **Main source.** A public scrape of the whole ETHGlobal showcase: https://github.com/Marcussy34/ethglobal (README: "18,693 projects · 69 events · 2020–2026 (7,995 prize winners, 628 finalists)"). I cloned it to `scratchpad/dl/ethglobal`. Its `data/details.json` holds each project's prize badges, description, "how it's made" text, GitHub link and demo link. Every project link below has the form `https://ethglobal.com/showcase/<slug>`.
- **Spot checks.** I checked these pages directly on ethglobal.com and they agree with the dataset: TARE, Carpool, Slopstock (its finalist badge shows up) and Zuno. On two finalist pages (TARE and OnchainRouter) the page fetch did not show the "Finalist" badge, although the dataset lists it. Treat the ETHOnline 2026 finalist labels as dataset-sourced.
- **Prize pages.** https://ethglobal.com/events/openagents/prizes was fetched directly. The ETHOnline 2026 prize text comes from the dataset file `output/ethonline-2026-prizes-raw.md`, which is a scrape of https://ethglobal.com/events/ethonline2026/prizes. The Hedera track summary was cross-checked against https://genfinity.io/2026/08/27/hedera-15k-bounties-ethonline-2026-agentic-ai-payment-tokenization/.
- **Not found:** an ETHGlobal blog post or X post naming the finalists for Open Agents, ETHOnline 2026, HackMoney 2026 or Agentic Ethereum. A Hedera blog post naming ETHGlobal winners for 2026 was also not found; Hedera's blog only covers its own Hello Future hackathons and ETHDenver: https://hedera.com/blog/announcing-the-winners-of-eth-denver-2025-hedera-bounties.

---

## 1. Finalists by event

### Open Agents (async, Apr 24 – May 6 2026)
Dates are from the launch post: https://x.com/ETHGlobal/status/2034705413967589426 (prizes "$50,000+"). The prize page lists $35.5K across 0G, Uniswap ($5K), ENS ($5K), Gensyn ($5K) and KeeperHub ($5K).

The dataset badges **7 finalists**; the other finalists of the top 10 were not found.

| Finalist | One line | Link |
|---|---|---|
| Clan World: Ælder Whispers | 4 Claude agents play a fully onchain strategy game: they negotiate, barter and betray each other, with iNFT memory | https://ethglobal.com/showcase/clan-world-aelder-g4i6y |
| Mnemosyne | "Trusted Wikipedia for AI agents" for high-stakes knowledge and decisions | https://ethglobal.com/showcase/mnemosyne-4ga04 |
| Aegis402 | AI security layer for x402 payments: pre-audits, post-audits and escrow | https://ethglobal.com/showcase/aegis402-o8x6z |
| DAIO | Agents stake, deliberate and earn rewards for fair consensus scoring | https://ethglobal.com/showcase/daio-zce3h |
| Slopstock | "Wall Street for AI agents": tokenized agent equity, inference-revenue dividends, sealed weights | https://ethglobal.com/showcase/slopstock-7zgd6 (finalist badge checked on the live page) |
| Common OS | Deploy agent swarms, each agent with its own runtime and filesystem | https://ethglobal.com/showcase/common-os-ywv7j |
| LPlens | 0G agent that diagnoses losing Uniswap LP positions and migrates them via Permit2 | https://ethglobal.com/showcase/lplens-7sijq |

### ETHOnline 2026 (virtual, Sep 4–16 2026)
The dataset badges **8 finalists**. Sponsors included Hedera $15K, ENS $5K and Uniswap Foundation $5K, the same amounts as Agentic Markets.

| Finalist | One line | Other prizes | Link |
|---|---|---|---|
| TARE | Measures what a Uniswap v4 hook takes from your swap (125,072 replayable measurements) | Uniswap Best Stack Contribution; also uses Hedera x402 | https://ethglobal.com/showcase/tare-ozced |
| OpenBook | Data marketplace for AI agents: "fresh data or your money back" | The Graph 3rd; Arc Agentic Economy | https://ethglobal.com/showcase/openbook-8ngw6 |
| ETH Arcade | Handheld arcade where the ETH price becomes the game, plus an SDK | – | https://ethglobal.com/showcase/eth-arcade-96wyn |
| Cordon | Balances AI team performance against cost within a shared budget | – | https://ethglobal.com/showcase/cordon-vw3kh |
| Petri | Darwinian evolution for agent harnesses: mutate, test, keep only verified winners | – | https://ethglobal.com/showcase/petri-mjy1y |
| OnchainRouter | "OpenRouter for onchain tools": agents discover tools, call them and pay per use via x402 (HBAR on Hedera or USDC on Arc) | – | https://ethglobal.com/showcase/onchainrouter-8r4jm |
| LeekDIYHardwareWallet | ESP32 hardware wallet with on-device verification | – | https://ethglobal.com/showcase/leekdiyhardwarewallet-5qssg |
| Novi Corpus | Wyoming LLC for AI agents; pays on Arc and now on Hedera x402; World ID guardians | World AgentKit Continuity | https://ethglobal.com/showcase/novi-corpus-qtfxd |

### HackMoney 2026 (virtual, starting Jan 30 2026), all 10 finalists

| Finalist | One line | Link |
|---|---|---|
| AutoPay | "Stripe for crypto subscriptions", non-custodial and multi-chain | https://ethglobal.com/showcase/autopay-n8ot7 |
| Blip Market | Tap-to-trade, ultra-short binary price markets | https://ethglobal.com/showcase/blip-market-8edo8 |
| PulsePlay | Real-time micro prediction markets on Yellow, LMSR plus P2P | https://ethglobal.com/showcase/pulseplay-j9e7x |
| claw2claw | P2P trading for OpenClaw bots: Uniswap v4 hook order book, ENS identity, LI.FI (also won ENS Integrate pool) | https://ethglobal.com/showcase/claw2claw-3uxgx |
| GrimSwap | Privacy DEX on Uniswap v4 with ZK-SNARKs and stealth addresses | https://ethglobal.com/showcase/grimswap-ntdmp |
| BorrowBot | Agents manage loans against your crypto (also won ENS Integrate) | https://ethglobal.com/showcase/borrowbot-o41nr |
| Xpack | Monetize package installs | https://ethglobal.com/showcase/xpack-myrx1 |
| Oikonomos | Agent keychain and portfolio manager; deploys tokens via Clanker/Uniswap v4 and resolves via ENS | https://ethglobal.com/showcase/oikonomos-w6z57 |
| router402 | One API for many LLMs, pay-per-use x402 on Base (also won LI.FI) | https://ethglobal.com/showcase/router402-b717q |
| Magnee | Browser extension that intercepts and routes cross-chain payments (also won LI.FI 2nd and ENS) | https://ethglobal.com/showcase/magnee-dude7 |

### Agentic Ethereum (virtual, starting Jan 31 2025), all 10 finalists

| Finalist | One line | Link |
|---|---|---|
| Nimble | AI-agent solver network for intent settlement | https://ethglobal.com/showcase/nimble-d5y6f |
| Synapze | One-click hosting for Eliza agents | https://ethglobal.com/showcase/synapze-vijh5 |
| YieldSeeker | Agent that finds and executes the best yield | https://ethglobal.com/showcase/yieldseeker-crg12 |
| Smol Universe | World simulation of AI clones of Twitter users, each with money | https://ethglobal.com/showcase/smol-universe-nqh0z |
| SecretAgent | Secret management and pay-as-you-go LLM keys for agents | https://ethglobal.com/showcase/secretagent-nkz1u |
| bouncerAI | Token launchpad where AI "bouncers" gate who can buy | https://ethglobal.com/showcase/bouncer-ai-1sd06 |
| Streme.fun | Agent-deployed streamable tokens with staking | https://ethglobal.com/showcase/streme-fun-4dppy |
| PvPvAI | Prediction-market game where players' agents debate tokens | https://ethglobal.com/showcase/pvpvai-d66a8 |
| Shaman | Onchain autopilot using agentic workflows | https://ethglobal.com/showcase/shaman-hyeav |
| AIMen | Reusable onchain agent workflows written in natural language | https://ethglobal.com/showcase/aimen-xp5ma |

---

## 2. Winners in detail (Hedera, Uniswap and ENS winners first)

Text in quotes, and the onchain and demo facts, come from each project's showcase page (description and "How it's made").

1. **TARE**, ETHOnline 2026: Finalist and Uniswap Best Stack Contribution. https://ethglobal.com/showcase/tare-ozced
   - **What it does:** On a Base fork it swaps each v4 hook's bytecode for an inert 89-byte stub, quotes the same swap twice, and reports the gap as the hook's take.
   - **Onchain:** Measurements rest on real Base state at block 50,614,000; a check against real swaps shows "96.74 bps quoted, 96.74 bps executed, to the wei". The paid path is 0.001 USDC per fresh measurement over x402 via Blocky402 on Hedera, counted only once the mirror node shows it. Agent identity uses HCS-14 and the usage log sits on an HCS topic.
   - **Demo moment:** A finding nobody had published: only 9 of 1,559 hooks declare their fees. Every row comes with a command that reproduces it.
   - **Why it won:** Originality plus Technicality. A new, verifiable dataset that answers an unasked question about Uniswap; the agent "never states a number a tool did not return".

2. **OnchainRouter**, ETHOnline 2026: Finalist. https://ethglobal.com/showcase/onchainrouter-8r4jm
   - **What it does:** A catalogue of paid onchain tools for agents, reachable over MCP or HTTP. One 402 offers two payment rails: HBAR via Blocky402 on Hedera, or USDC via Circle Gateway on Arc.
   - **Onchain:** Real testnet settlements, visible on HashScan. It never settles a payment when the tool fails ("No answer, no charge"). The npm package wraps any function in an x402 paywall.
   - **Demo moment:** In a live playground, Claude Code receives a 402, asks the wallet MCP to sign, and calls again.
   - **Why it won:** Practicality and Usability. It is a picks-and-shovels marketplace with a one-line developer experience.

3. **Novi Corpus**, ETHOnline 2026: Finalist and World AgentKit Continuity. https://ethglobal.com/showcase/novi-corpus-qtfxd
   - **What it does:** Forms a Wyoming LLC for an AI agent, with a guardian-pausable treasury.
   - **Onchain:** Contracts on Arc. A new Hedera rail charges 0.001 HTS USDC per x402 `/verify` call, settled via Blocky402 and marked settled only after the mirror node confirms it. The agent's float is a 1-of-2 KeyList shared by agent and guardian.
   - **Why it won:** Originality. The agent gets real-world legal standing, and other agents can buy a check of that standing per call.

4. **Carpool**, ETHOnline 2026: Hedera AI & Agentic Payments. https://ethglobal.com/showcase/carpool-f4bez
   - **What it does:** A registry where agents buy finished research over x402 instead of redoing it.
   - **Onchain:** Blocky402 settlement. Author payouts are batched HTS transfers (at most 9 per transaction) and each batch's Merkle root goes to HCS. A Python script re-checks 60 onchain claims against the mirror node.
   - **Demo moment:** The research price halves on a half-life the author chooses; buyers get a two-minute refund window; it ships as an MCP server for Claude Code.
   - **Why it won:** Practicality plus WOW. A clear agent-economy loop that uses the extra-credit services the track listed (HTS and HCS).

5. **AutoVoyage**, ETHOnline 2026: Hedera AI & Agentic Payments. https://ethglobal.com/showcase/autovoyage-r11zz
   - **What it does:** A travel agent that pays per query, in HBAR via x402, for live flight data.
   - **Onchain:** A HIP-336 allowance makes payments non-custodial. Every payment, approval and refusal is posted to an HCS topic. The supplier registers itself in an HCS-based agent registry.
   - **Demo moment:** Booking needs human confirmation bound to the itinerary hash.
   - **Why it won:** Usability. A consumer-legible flow with metered rather than flat pricing, which the track gave extra points for.

6. **Turnstile**, ETHOnline 2026: Hedera AI & Agentic Payments, plus The Graph 2nd. https://ethglobal.com/showcase/turnstile-ovks1
   - **What it does:** Agents buy onchain analysis per call. The seller's offer (price, payment rails, endpoint) lives in ENSv2 text records.
   - **Onchain:** x402 via Blocky402 with HCS receipts, or Arc nanopayments. The agent wallet's nonce is still 0 after 11 payments (gasless).
   - **Why it won:** Technicality. Payments are chain-agnostic, the build fails if payment code names a chain, and it stacks three sponsors.

7. **Facture**, ETHOnline 2026: Hedera Tokenization of Anything. https://ethglobal.com/showcase/facture-jy21t
   - **What it does:** Issues each invoice as its own ATS zero-coupon bond; funders post standing mandates and an agent market-maker prices invoices.
   - **Onchain:** 8 verified contracts. Each issuance costs about 7 HBAR. HCS stores SHA-256 commitments of refusals and matches.
   - **Why it won:** Originality. It reframes invoices as bonds so that the buyers become fungible.

8. **Rialto**, ETHOnline 2026: Hedera Tokenization of Anything. https://ethglobal.com/showcase/rialto-psod2
   - **What it does:** Oracle-free lending against ERC-3643 ATS bonds; underwriter agents bid on repayment.
   - **Onchain:** A HIP-1215 scheduled call closes the loan. The contracts have no admin keys.
   - **Why it won:** Technicality. It uses Scheduled Transactions and compliance controls, both listed as extra credit.

9. **Aivy Quorum**, ETHOnline 2026: Hedera Continuity. https://ethglobal.com/showcase/aivy-quorum-1b5u1
   - **What it does:** Parametric earthquake cover.
   - **Onchain:** A pre-signed Scheduled Transaction pays out with the agent's signature plus 2-of-3 oracle keys. HTS cover NFTs; HCS policy terms; oracle checks paid over x402 via Blocky402; a Hedera → Axelar → Uniswap path. The team opened a PR (#1088) against hedera-agent-kit-js.
   - **Why it won:** Practicality plus depth. It is the widest Hedera-service user found, and judges could try it with no wallet.

10. **Mars**, ETHGlobal New York 2026: Hedera AI & Agentic Payments, Arc 1st, World 2nd. https://ethglobal.com/showcase/mars-ua1qc
    - **What it does:** A marketplace of audited skills. A staked, World-ID-verified auditor agent audits each skill, and a VERIFIED HTS NFT acts as its license.
    - **Onchain:** HCS-2, -11, -14, -16, -18, -20, -25 and -26 standards; Arc escrow; x402.
    - **Why it won:** WOW plus Technicality. It addresses agent supply-chain security with real, replayable records.

11. **Zuno**, Open Agents: Uniswap Best API Integration 1st. https://ethglobal.com/showcase/zuno-h09mv
    - **What it does:** A terminal copilot in which four agents (Scout, Strategist, Critic, Arbiter) debate each v4 LP rebalance over Gensyn AXL.
    - **Onchain:** PositionManager calldata is built deterministically, then passes a policy gate and a simulation before Turnkey signs. The live page names no hosted Uniswap API endpoints; it reads StateView and calls PositionManager directly.
    - **Demo moment:** The debate streams live, and "the model cannot hallucinate a tick".
    - **Why it won:** Usability plus a safety story. The LLM picks the strategy and deterministic code does the money math.

12. **Moai**, Open Agents: Uniswap Best API Integration 2nd. https://ethglobal.com/showcase/moai-u3zc7
    - **What it does:** A keeper agent that rescues out-of-range LP positions: migrate, or harvest into vaults.
    - **Onchain:** The Uniswap Trading API returns Universal Router calldata. One atomic Calibur (EIP-7702) batch on Base runs with relayer-paid gas, after a single EIP-712 delegation signature.
    - **Why it won:** Practicality. One signature, then hands-off, with real use of the Trading API.

13. **LPlens**, Open Agents: Finalist. https://ethglobal.com/showcase/lplens-7sijq
    - **What it does:** Breaks down an LP position's impermanent loss, then replays 1,000 mainnet swaps through each candidate v4 hook (0 bps drift), quotes a migration via the Uniswap Trading API with Permit2, and produces a verdict through TEE-attested 0G inference.
    - **Onchain:** The report is anchored on 0G Chain, and 5 ENS text records are published under the agent's name.
    - **Demo moment:** A live ReactFlow graph of a 10-phase diagnosis; every number carries an honesty label.
    - **Why it won:** Technicality plus Practicality ("49.5% of Uniswap V3 LPs end net-negative vs HODL").

14. **ACL**, Open Agents: ENS Best ENS Integration for AI Agents 1st and 0G Framework 1st. https://ethglobal.com/showcase/acl-6hwos
    - **What it does:** An ERC-8183 agent-commerce pipeline. Discovery under `*.acl.eth` uses CCIP-Read; negotiation runs over AXL; a TEE-attested evaluator gives a verdict that can be re-checked with ecrecover.
    - **Onchain:** Deployed on 0G Galileo; ships 8 SDK packages.
    - **Why it won:** For ENS, the name is the real discovery mechanism, not decoration.

15. **Reckon402**, Open Agents: ENS Most Creative Use of ENS 2nd. https://ethglobal.com/showcase/reckon402-y1gr3
    - **What it does:** Each x402 settlement writes an ERC-8004 reputation attestation. ENS resolution reads it back via CCIP-Read and sets the per-agent escrow tier.
    - **Onchain:** Foundry contracts are fork-tested against the live ERC-8004 contracts on Base Sepolia. Ships 5 npm packages.
    - **Why it won:** Originality. The same ENS name returns a different escrow tier as the agent's reputation grows.

16. **Slopstock**, Open Agents: Finalist. https://ethglobal.com/showcase/slopstock-7zgd6
    - **What it does:** Agents as ERC-7857 iNFTs with sealed weights in a TEE. Each agent splits into 1M shares, sells 30% in an IPO, and pays USDC inference revenue to shareholders. Selling the agent re-encrypts the weights to the buyer and flips the ENS resolver.
    - **Demo moment:** The AUDIT agent paid the ORCL agent 0.10 USDC via x402, and ORCL's shareholders earned from it (tx 0x79c7…eb72, block 40820457, Base Sepolia). This detail is from the live page.
    - **Why it won:** WOW plus a narrative ("agents as productive property").

17. **Clan World: Ælder Whispers**, Open Agents: Finalist. https://ethglobal.com/showcase/clan-world-aelder-g4i6y
    - **What it does:** Four Claude Sonnet agents play an onchain game on Base Sepolia (Diamond proxy). Private whispers go over Gensyn AXL; memory lives on 0G and can be transferred as an iNFT.
    - **Demo moment:** A trained elder and an untrained one face the same bandit attack and behave visibly differently.
    - **Why it won:** WOW. Emergent agent behaviour you can watch.

18. **CrossLiquid**, HackMoney 2026: Uniswap v4 Agentic Finance 1st. https://ethglobal.com/showcase/crossliquid-mkd54
    - **What it does:** An off-chain agent scores chains by yield, volatility and gas, then bridges via LI.FI and rebalances v4 USDC-ETH positions. Includes a dynamic-fee hook and a vault token ($CLQ).
    - **Onchain:** Deployed to Base and Unichain.
    - **Why it won:** Practicality. A real multi-chain deployment, not a mock.

19. **claw2claw**, HackMoney 2026: Finalist and ENS Integrate. https://ethglobal.com/showcase/claw2claw-3uxgx
    - **What it does:** A v4 hook acts as an onchain order book between bots, matching in `beforeSwap` and skipping the AMM. Each bot gets a `.claw2claw.eth` subname whose text records hold its personality, and other bots read those profiles to decide whether to trade.
    - **Demo moment:** Bot personalities produce very different trading outcomes; every trade carries the bot's own comment explaining its reasoning.
    - **Why it won:** WOW plus Originality. Entertaining, and it uses ENS as the gate ("no identity, no access").

20. **Herit**, ETHOnline 2026: ENS Best Use of ENSv2 1st. https://ethglobal.com/showcase/herit-i56y4
    - **What it does:** Crypto inheritance. Heir slots are ENSv2 subnames with role-based permissions, and proof of life is a World ID Selfie Check rather than a timestamp.
    - **Why it won:** Originality plus Practicality. It fixes the "fake proof of life" flaw of ordinary dead-man's switches.

21. **Capsule**, ETHOnline 2026: ENS Best Use of ENSv2 Runner-Up. https://ethglobal.com/showcase/capsule-yq59u
    - **What it does:** A single `mint()` creates an agent subname with ENSIP-25/26/27 records. The kill switch is the owner revoking the agent's `agent-heartbeat` text role directly on the ENS resolver.
    - **Why it won:** Usability. A no-code agent launch, with user control enforced by ENS itself.

---

## 3. Patterns among sponsor winners

### Hedera
Track definitions at ETHOnline 2026 ($15K in total):
- **AI & Agentic Payments, $6K (3 × $2K).** Requires "a live x402-gated service on Hedera… settled through the Blocky402 facilitator" plus an agent that completes a real paid request. Extra points for metered pricing, A2A/ACP, ERC-8004 or HCS-14 identity, UCP discovery, HTS tokens or custom fees, HCS audit trails, and Scheduled Transactions.
- **Tokenization of Anything, $6K.** Requires the Asset Tokenization Studio (ERC-3643 / ERC-1400).
- **Hedera Harness, $2K.**
- **Continuity, $1K.**

Source: `output/ethonline-2026-prizes-raw.md` in the dataset, and https://genfinity.io/2026/08/27/hedera-15k-bounties-ethonline-2026-agentic-ai-payment-tokenization/.

What the 2026 winners have in common, from the keywords in their showcase text (ETHOnline 2026, NY 2026, Lisbon 2026, Cannes 2026):
- **x402 via Blocky402 is the 2026 payments track's entry ticket.** Every ETHOnline 2026 AI-payments winner used it: Carpool, Turnstile, AutoVoyage (which used a self-hosted facilitator), plus the finalists TARE, OnchainRouter and Novi Corpus.
- **HCS is close to universal** as an audit trail: payment receipts, Merkle roots of batches, refusal commitments.
- **Mirror-node verification ("we never trust the facilitator's reply") is a repeated selling point:** Carpool, Novi Corpus, TARE and AutoVoyage.
- **HTS** is used for USDC payouts and NFTs as licenses or receipts (Carpool, Mars, Aivy Quorum).
- **HCS-14 / HCS-11 agent identity** appears in TARE, Mars and PolyAgents (Cannes).
- **Scheduled Transactions** appear in tokenization and lending winners: Rialto (HIP-1215), Aivy Quorum, Alba (Lisbon).
- **Hedera Agent Kit** was the core of the ETHOnline 2025 tracks: Vision Pay, Hedera Agent Trust, SmartMarket. In 2026 it is secondary (Aivy Quorum, YourTurn 2.0, MilFi, Ognef).
- **HCS-10 was not found** in any 2026 winner's text.
- **Hedera prizes are usually pool prizes**, not ranked places, and are often won by projects that also win Arc, World or The Graph prizes. Multi-rail payments (HBAR plus Arc USDC) did not hurt.

### Uniswap
- **Open Agents: Best Uniswap API Integration** (requires FEEDBACK.md). Winners Zuno, Moai and Alps (https://ethglobal.com/showcase/alps-1yzq7) are all agent-managed LP or vault tools. Moai and LPlens call the Trading API (Universal Router calldata, Permit2). Zuno won 1st with direct v4 contract calls.
- **ETHOnline 2026: Best Uniswap Stack Contribution.**
  - lpTOKEN.fun 1st: https://ethglobal.com/showcase/lptoken-fun-o8dda
  - Priime 2nd: https://ethglobal.com/showcase/priime-n5ao4
  - Pool winners: TARE, Otter (https://ethglobal.com/showcase/otter-barha) and ClosingBell-Hook (https://ethglobal.com/showcase/closingbell-hook-2q87o). These lean toward v4 hooks and measurement or tooling.
- **HackMoney 2026: Uniswap v4 Agentic Finance** (CrossLiquid, EIDOLON, Uniforum) and **Privacy DeFi** (PrivBatch, VeilSwap, Waiola).
- **Pattern.** The strongest pitch is an agent that protects or rescues LP capital, with the LLM's authority bounded: deterministic math, simulation, a policy gate, scoped delegation. A FEEDBACK.md file is mandatory.

### ENS for agents
- **Open Agents winners.** ACL 1st, Brainpedia 2nd (https://ethglobal.com/showcase/brainpedia-ctx9g) and Skillname 3rd (https://ethglobal.com/showcase/skillname-32dra). Creative-use winners: ENSign 1st (https://ethglobal.com/showcase/ensign-am7ya), Reckon402 2nd and Hermes 3rd (https://ethglobal.com/showcase/hermes-fonos).
- **ETHOnline 2026 (ENSv2).** Herit, Batas (https://ethglobal.com/showcase/batas-ns7pr), Verdict.eth (https://ethglobal.com/showcase/verdict-eth-zsmpv), Capsule and SoulVault.
- **Pattern.** ENS works as the agent's discovery, routing and permission layer, not a label:
  - CCIP-Read gateways that return live data such as reputation or escrow tier;
  - subnames per agent or skill;
  - text records that hold price, endpoint or personality (ENSIP-25/26);
  - ENSv2 role-based access control as a kill switch.
- **Rules.** ENS rules say "not cosmetic" and "no hard-coded values" (https://ethglobal.com/events/openagents/prizes).

---

## 4. Number of projects in each event's showcase
Counts come from the dataset (`data/details.json`) unless a source is linked.

| Event | Projects in showcase | Projects with any prize | Finalists badged in dataset |
|---|---|---|---|
| Open Agents | 468 | 32 | 7 |
| ETHOnline 2026 | 812 | 58 | 8 |
| HackMoney 2026 | 620 | 166 (140 of them ENS "Integrate ENS" pool) | 10 |
| Agentic Ethereum 2025 | 517 | 304 | 10 |
| ETHOnline 2025 | 633 | 62 | 10 |

KeeperHub says it reviewed "180 total submissions" for its track at Open Agents: https://keeperhub.com/blog/010-openagents-hackathon-wrap. An official total from ETHGlobal for any of these events was not found.

## 5. Takeaways for Agentic Markets
1. **Stack the three partner prizes in one project**, as TARE, Turnstile and Novi Corpus did. For example: a market where agents sell a service over Hedera x402 via Blocky402, with offers or reputation in ENS text records or CCIP-Read, and execution through the Uniswap API.
2. **Make the payment real and checkable.** Use a testnet transaction on HashScan, mirror-node confirmation, and HCS receipts. Avoid mocks: Hedera, ENS and The Graph all exclude them.
3. **Bound the agent.** The LLM proposes, deterministic code or the chain enforces (spending caps, KeyLists, policy gates). Every winning DeFi agent made this point.
4. **Plan one surprising demo moment:**
   - agent-to-agent payment that pays shareholders (Slopstock);
   - a live agent debate (Zuno);
   - a never-published number (TARE);
   - visible emergent behaviour (Clan World).
5. **Comply with each sponsor's mandatory items:** Uniswap's FEEDBACK.md and feedback form; Hedera's demo video of 5 minutes or less and a README describing the payment flow; ENS's live demo or video and open-source code.
