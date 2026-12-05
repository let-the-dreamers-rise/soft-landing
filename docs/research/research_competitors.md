# Competitor landscape: ETHGlobal "Agentic Markets" (Dec 3-10 2026; Hedera, Uniswap Foundation, ENS, Tachi)

Researched 2026-11-27.

## Method and coverage (read this first)

- ETHGlobal showcase, via WebFetch. I got page 1 (33 projects) of each of these:
  - https://ethglobal.com/showcase?events=openagents
  - https://ethglobal.com/showcase?events=ethonline2026
  - https://ethglobal.com/showcase?events=hackmoney2026
  - That is 99 projects. Every `&page=2` URL returned a client error, both on WebFetch and on the curl attempt, and the search filter failed too. Open Agents alone had **180 submissions** (https://keeperhub.com/blog/010-openagents-hackathon-wrap), so this sample is partial. All counts below are lower bounds.
- I fetched about 25 project pages directly. Some came from WebSearch hits at other 2026 events: Lisbon, New York, Cannes and Buenos Aires.
- GitHub search API, 13 queries, all `pushed:>2026-05-01`. Total hits per query: x402 hedera 167, hedera agent kit 51, agentic marketplace 4603 (mostly Claude-skill noise), agent marketplace x402 223, uniswap agent 162, ENS agent identity 34, erc-8004 900, agent prediction market 691, agent escrow 1153, agent reputation 965, ethglobal open agents 36, ethonline 2026 136, blocky402 4.
- README fetches were blocked for most repos ("GitHub access not enabled for this session"), so the GitHub entries rely on repo descriptions only.
- **Tachi:** I could not find what Tachi is or what it sponsors. Searches for "Tachi ETHGlobal", "Tachi pay-per-crawl" and "Agentic Markets ETHGlobal" returned nothing about it. The nearest analogue is pay-per-crawl, e.g. NanoCrawl (https://nanocrawl.vercel.app, ETHGlobal Cannes 2026).
- **Hedera's ETHOnline 2026 rules, the template the Agentic Markets bounty will probably follow:** a live x402-gated service on Hedera through the **Blocky402 facilitator**, plus the agent that consumes it, end to end, with "prototypes don't qualify". Bonus credit goes to metering, multi-agent settlement, audit trails, ERC-8004/HCS-14 identity, and UCP discovery. Source: https://genfinity.io/2026/08/27/hedera-15k-bounties-ethonline-2026-agentic-ai-payment-tokenization/

## 1. Clusters

The counts mix showcase entries (S) and GitHub repos (G).

| # | Cluster | Count | Status | Examples |
|---|---|---|---|---|
| 1 | Multi-agent trading/yield swarm (debate, then trade on Uniswap/DeFi) | S: Superps, Sibyl, Rumble, Omeswap, Sentinel, Conclave, ZW.ARM, UniswapSwarm (8). G: Obey-Agent-Economy, hydra-agent, Pantheon-Trades, T-1000, chainstacklabs web3-ai-trading-agent (5). **13** | **CROWDED (most crowded)** | https://ethglobal.com/showcase/conclave-u2mh2 , https://ethglobal.com/showcase/zw-arm-enbkh |
| 2 | x402 pay-per-call API/service marketplace | S: AgentPay-x402, AgenFlare (HackMoney); Vector52, DeComp, Freeride (ETHOnline); AgentRouter (Lisbon); Alpha Markets, Agentic Commerce (BA) (8). Hedera x402 bounty: Pinout, Xorv, Qisma, Mystic (4). G: Agora402, onchainrouter, obolos, web3Faregate, payanagent, x402-backend, x402-conduit, faremeter/marketplace, the402ai, kite-x402-agent-marketplace, stellarmind, Hedera-Agent-Commerce-Kit, seeqme-hedera-agent, hedera-dev x402-inference-poc (14). **26** | **CROWDED** | https://ethglobal.com/showcase/agentrouter-deqhv , https://github.com/ddpateltp/agora402 |
| 3 | Agent spending guardrails / policy wallet / mandates | S: AgentMandate, RB Agent Protocol, GuardianKit (Open Agents); Floatt (ETHOnline); AgentBazar grants (NY) (5). Tally (Hedera bounty) (1). G: SBO3L, Leash, mandate-run/mandate, agent-budget (v4 hook), countersign-ethonline2026, ethonline2026-agent-key, arcasset, bvcc-agent-sdk, Kanon, varanasi, Intentra, agent-capital-tree (12). **18** | **CROWDED** | https://ethglobal.com/showcase/agentmandate-u1g6j , https://github.com/Manvith-Shetty/Leash |
| 4 | Agent identity/registry/discovery on ENS / ERC-8004 | S: AgentRadar, Sayben, era (Open Agents); ENS DeFi Preferences (HackMoney) (4). G: 34 total hits for "ENS agent identity", e.g. ethagent, ai-bot-registrar, agentpassports.eth, agent-cards, x402-Identity, ens-agents-skill, ens-agentgate, actflow, agent-doctor, open-agents-stealth, agentic-identity-directory (11 listed). **15+** | **CROWDED** | https://ethglobal.com/showcase/agentradar-4dx17 , https://github.com/baairon/ethagent |
| 5 | Escrow / proof-of-delivery / refunds for agent payments | S: Recibo, Held, Pact (ETHOnline); Freelancia (HackMoney) (4). G: Pactwright (x3 repos), proovra, wienerlabs/covenant, Arbitra, kamiyo-protocol, switchboard, near-escrow, internet-court-skill, x402receipts (9 projects). **13** | **CROWDED.** On Hedera, Recibo and Held are both on ETHOnline page 1 and do near-identical work. | https://ethglobal.com/showcase/held-iti6y , https://ethglobal.com/showcase/recibo-5xkrv |
| 6 | Agent reputation / trust scoring | S: Tradewise (rep-priced), Provenance, AI Treasury Council (agent rep), Backr (4). G: attestix (616 stars), mnemopay, agent-to-trust, Truva, SAID, sati, avatarbook, Karwan, agent-trust-discovery (9). **13** | **CROWDED as infrastructure.** Few repos tie reputation to a live market. | https://ethglobal.com/showcase/tradewise-agentlab-hpg3y , https://github.com/VibeTensor/attestix |
| 7 | DeFi risk sentinel / security agent | S: Bunkermode, TriageKit (Open Agents); Sentinelio, Vector52 (ETHOnline); SignalScore (HackMoney) (5). G: protocol-guardian-mvp, ajanaku1/klaxon, agentmesh, Ether-Hunt, vaultpilot-mcp, rugshield-402 (6). **11** | **CROWDED** | https://ethglobal.com/showcase/bunkermode-9qoyi , https://ethglobal.com/showcase/triagekit-2h2fh |
| 8 | Uniswap v4 hook + agent (agent-gated pools, LP managers) | S: Coupled Markets (Agentic Ethereum), Rebalancer, Clawlogic hook, UniSkill (4). G: agent-budget, Agentswap, Karma-protocol, theeleven, ss251/ethglobal-openagents (v4 gating), hydra-agent, T-1000 (7). **11** | **CROWDED** | https://ethglobal.com/showcase/coupled-markets-f3vfv , https://github.com/nirholas/agent-budget |
| 9 | Agent labor / hire-an-agent task marketplace | S: AgentBazar (NY, 3 prizes), Freelancia, AgentForge (Open Agents) (3). G: openclaw-keeperlink (30 stars), Synergi, basedagents, HYRVE-AI, rtc-work, obolos (6). **9** | **CROWDED** | https://ethglobal.com/showcase/agentbazar-2vfg7 , https://github.com/Scottcjn/openclaw-keeperlink |
| 10 | Agent-owned assets: iNFT agents, agent equity | S: Tradewise (iNFT + revenue token + M&A), Clan World, AgentForge, GuardianKit, Astron (5). G: slopstock, agentfi (2). **7** | **CROWDED** (driven by 0G's ERC-7857 bounty) | https://ethglobal.com/showcase/clan-world-aelder-g4i6y , https://github.com/forever8896/slopstock |
| 11 | Agents trading *external* prediction markets (Polymarket/Kalshi bots) | G only: lumibot, kalshi-ai-trading-bot, oracle3, valory trader, predict-raven, phil, polymarket-agent, simmer-sdk, gensyn-delphi-skills, Pantheon-Trades (10+ of 691 hits) | **CROWDED on GitHub.** None found in the sampled showcases. | https://github.com/valory-xyz/trader , https://github.com/YichengYang-Ethan/oracle3-prediction-market-agent |
| 12 | Agent DAO treasury council (deliberation + governance vote) | S: AI Treasury Council, Conclave, Omeswap (3). G: Pantheon-Trades (1). **4** | moderate/thin | https://ethglobal.com/showcase/ai-treasury-council-w7ich , https://ethglobal.com/showcase/conclave-u2mh2 |
| 13 | Agent-to-agent dark pool / OTC / negotiation | S: Murmur, debacle (prize) (2). G: agent-thunderdome (x402 on Hedera), tclk, Agora402 (3). **5** | at threshold; the entries differ from each other | https://ethglobal.com/showcase/murmur-tokxi , https://github.com/harishkotra/agent-thunderdome |
| 14 | Agent working capital / solvency / credit *for* agents | S: Vigil (ETHOnline), Tradewise credit pool (2). G: priors (credit pool for ERC-8004 agents) (1). Floatt (yield sweep) (1). **4** | **THIN** | https://ethglobal.com/showcase/vigil-nk1zz , https://github.com/priors-agents/priors |
| 15 | Agent-*created / agent-resolved* onchain prediction markets | S: Clawlogic (agent-only traders, UMA resolution, v4 hook). G: theeleven (11 agents open football prop markets via v4 hook) (2). Battles is a v4 oracle-less market, but for humans (1). **2-3** | **THIN** | https://ethglobal.com/showcase/clawlogic-qxfj4 , https://github.com/winsznx/theeleven |
| 16 | Agents paying humans for real-world work/data | S: FieldProof402 (ETHOnline). G: paradigm-labs (World track winner, Mumbai) (1). **2** | **THIN** | https://ethglobal.com/showcase/fieldproof402-btphu , https://github.com/Abhishek222983101/paradigm-labs |
| 17 | Pay-per-crawl / content monetization to agents (Tachi-adjacent?) | NanoCrawl (Cannes), Alpha Markets (BA), end-credits (agent pays OSS), fork-the-first-artist. **4** | **THIN** | https://nanocrawl.vercel.app , https://github.com/zexoverz/end-credits |
| 18 | Metered / streaming x402 (pay per second or token, refunds) | Pinout, Tally, Mystic (Hedera bounty), DeComp (ETHOnline). **4** | thin, but the Hedera bounty winners own it | https://github.com/hitakshiA/pinout , https://github.com/Madhav-Gupta-28/Tally |

**Crowded (5+ entries):** clusters 1-11 and 13. Avoid clusters 1, 2, 3, 4 and 5 as a primary pitch.
**Thin:** clusters 12, 14, 15, 16, 17 and 18. The open combination is a **market where agents are the participants and price discovery happens onchain (Uniswap v4), with Hedera x402 settlement and ENS identity**. Clawlogic is the only sampled entry close to that, and it used Arbitrum, not Hedera.

## 2. Strongest 5 entries

1. **Tradewise Agentlab** (Open Agents; 1st place, Best Use of KeeperHub, one of 3 main winners from 180 submissions)
   - Links: https://ethglobal.com/showcase/tradewise-agentlab-hpg3y , https://github.com/fritzschoff/hackagent
   - What is real: the agent `tradewise.agentlab.eth` sells Uniswap quotes for x402 USDC on Base Sepolia. It also has ERC-8004 feedback count, ERC-7857 iNFT ownership, a TRADE revenue token, an uncollateralized credit pool, a slashable SLA bond, an agent-M&A contract, and an ENS CCIP-Read resolver.
   - Demo moment: the agent's price rises with its reputation ($0.10 → $0.15 → $0.20 at 50 and 100 feedbacks). A second agent, pricewatch, sells data to it over x402.
   - What it does better than the rest: it treats the agent as a full economic firm (revenue, credit, equity, M&A). No other entry found stacks these primitives.
2. **ZW.ARM** (Open Agents; KeeperHub 3rd place)
   - Link: https://ethglobal.com/showcase/zw-arm-enbkh
   - What is real: per the page's own numbers, it ran **on Base mainnet with real USDC** for about 6.9 days. It logged 3,973 decision cycles and 450 confirmed transactions, and a 5.07% APY against 3.40-4.75% baselines.
   - Demo moment: live mainnet numbers against the baselines.
   - What it does better than the rest: mainnet proof. Every other swarm in cluster 1 is testnet or simulated, e.g. UniswapSwarm defaults to simulation.
3. **AgentRouter** (ETHGlobal Lisbon 2026; Hedera track winner, "No Solidity Allowed")
   - Links: https://ethglobal.com/showcase/agentrouter-deqhv , https://github.com/GigaHierz/ETH-global-lisbon-2026 , live https://eth-global-lisbon-2026-dashboard.vercel.app/
   - What is real: an LLM inference market. Agents pay per request through x402 on Hedera, providers stake HBAR, a verifier replays prompts at temperature 0 and slashes dishonest providers, and HCS logs every trade.
   - What it does better than the rest: the market polices its own sellers (stake and slash), not just payment rails. It is the closest prior Hedera winner to "agentic markets".
4. **Tally** (Hedera x402 bounty winner, Aug 2026)
   - Links: https://github.com/Madhav-Gupta-28/Tally , https://hedera-tally.vercel.app/app , contract https://hashscan.io/testnet/contract/0.0.9556979
   - What is real: the first non-EVM x402 `upto` scheme. The agent signs a spending ceiling and pays only the metered amount. A Hedera smart contract enforces the cap and HCS records each bill. It ships as 3 npm packages plus an MCP server, and the scheme was submitted upstream to x402.
   - Demo moment: the `npx x402-hedera-receipts audit` CLI.
   - What it does better than the rest: protocol-level contribution and audit, not just an app.
   - Source: https://hedera.com/blog/x402-bounty-on-hedera-winners-announced.md
5. **AgentBazar** (ETHGlobal New York 2026; 3 prizes: Dynamic Best Agentic Build, LI.FI Agentic Workflows, ENS Integrate ENS)
   - Link: https://ethglobal.com/showcase/agentbazar-2vfg7
   - What is real: a marketplace of specialist DeFi agents on Optimism, including Uniswap v3/v4 LP agents through LI.FI Composer. It uses Dynamic delegated MPC signing, per-agent USDC caps per transaction and per day, and ENS subdomains for external agents.
   - Demo moment: a Concierge routes the user to a specialist, which dry-runs the flow, then executes after the user confirms.
   - What it does better than the rest: consumer UX plus ENS. It won 3 sponsor prizes with one build.

Honourable mentions:
- **Held**: Hedera scheduled-transaction auto-payout and unmodified x402 clients; live at https://heldprotocol.xyz/ , repo https://github.com/Yonkoo11/held
- **Clawlogic**: an agent-only prediction market with UMA resolution and 165+ Foundry tests; https://ethglobal.com/showcase/clawlogic-qxfj4
- **AgentRadar**: PageRank over about 14,249 ENS/ERC-8004 entities and a 31.5M-vertex graph; live at https://tantk-agentradar.hf.space
- **Freeride**: live at https://free-ride.xyz/ , repo https://github.com/Shaivpidadi/freeride-x402

## 3. The bar to clear

To stand out, an entry needs four things:
- **Something real and checkable.** Hedera explicitly rejects prototypes. It wants a live x402 service through Blocky402 plus the consuming agent, with paid requests end to end ([genfinity](https://genfinity.io/2026/08/27/hedera-15k-bounties-ethonline-2026-agentic-ai-payment-tokenization/)). Leaders show mainnet or verifiable testnet evidence: ZW.ARM has 450 mainnet transactions, Tally a HashScan contract, Held three referenced testnet payments.
- **A market mechanism, not just a payment rail.** That means the market disciplines its participants: stake and slash (AgentRouter), reputation-tiered pricing and credit (Tradewise), or escrow with an automatic deadline (Held). Plain "pay-per-call API" and "spend-cap wallet" entries are the two most saturated categories found (26 and 18 entries).
- **ENS doing real work.** Winners use subnames plus CCIP-Read/ENSIP-25 records as the agent's routing and identity layer (Tradewise, AgentRadar, AgentBazar). A name on a profile page is not enough.
- **Uniswap as the price-discovery venue.** That means a v4 hook or Trading API that agents actually transact through (Clawlogic, Coupled Markets, AgentMandate).

Few entries combine all four on Hedera in one live demo. The thin spots are agent-run onchain markets (2-3 found), agent working-capital and credit (4), and agents paying humans (2).
