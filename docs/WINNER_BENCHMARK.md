# Winner benchmark: Soft Landing vs past winners

Written Dec 6, 2026 on branch `kiro/ext`. The goal is Ash's rule: Soft Landing has to beat previous winners on every axis (idea, technical depth, sponsor integration, demo, UI, repo, docs, video, real usage). Target: ETHGlobal Agentic Markets Finalist, plus Hedera (both agent tracks), ENS and Tachi.

## How this was made, and its limits

- **Inputs:** `docs/research/*.md` (winner research, deep analysis, competitors, final prize text, session notes, the Dec 4 pick).
- **Live pages read on Dec 6.** ethglobal.com returns HTTP 403 to automated fetches. The showcase pages below were read through the copy at `ethglobal.vercel.app/showcase/<slug>` (same page structure; not verified as official): cashmeifyoucan, Vouch, Accrue, Canary, TARE, Slopstock. Finalist and prize badges come from the public scrape [Marcussy34/ethglobal](https://github.com/Marcussy34/ethglobal) (`output/corpus-*-winners.md`, `output/ny2026-finalist-winnings.md`). The TARE README was read from GitHub. The Hedera Apex winners come from [Hedera's winners post](https://hedera.com/blog/these-are-the-winners-of-the-hello-future-apex-hackathon/).
- **Not read:** the GitHub API was rate-limited, so most winner repos were judged from their showcase "How it's made" text, not their code. Where I did not read a repo, the repo column says so.
- **Ward** (named in the brief) won **no prize** at New York 2026 according to the dataset ("AI agent that hires humans and pays them in USDC, settled by sensor proof"). It is a precedent for the idea, not a winner, so it is left out of the winner table.
- **Tap2ETH** is listed as a Mumbai 2026 finalist in `winning-bar.md`. I could not confirm the badge (the Mumbai corpus is not in the dataset). Its repo exists ([team-somehow/tap2eth](https://github.com/team-somehow/tap2eth)).
- **Scores are my judgement** (1 to 10), made from each project's own text. A score of 10 means "the best I have seen on that axis in this set". Soft Landing gets two scores: **Now** (this branch on Dec 6, before merge and deploy) and **Merged** (what the spec promises once the four parallel runs merge and the live deploy runs). The Now column is the one a judge would see if we submitted this branch today.

---

## 1. The winners

TRL = technology readiness level (3 = proof of concept, 4 = lab-validated, 5 = working in a relevant environment, 6 = demonstrated in the real environment, 7 = live product).

| # | Project | Event and prize | What they built | Their wow moment | TRL | Repo quality | How they used the sponsor |
|---|---|---|---|---|---|---|---|
| 1 | [TARE](https://ethglobal.com/showcase/tare-ozced) | ETHOnline 2026: **Finalist**, Uniswap Best Stack Contribution | Measures what each Uniswap v4 hook takes from a swap by swapping the hook's bytecode for an inert stub on a pinned fork and quoting twice | "Nine of 1,559 hooks declare their fee", and every one of 125,072 rows has a command that reproduces it ("99.9942 bps, identical to the wei") | 5 | Read. 1,230 tests, a replay command for every number, honesty rules in the README, a section on what they could not do | Uniswap: V4Quoter, Universal Router calldata, Permit2. Hedera: 0.001 USDC per measurement over x402 via Blocky402, counted only after the mirror node confirms it; HCS-14 identity; HCS usage log |
| 2 | [Carpool](https://ethglobal.com/showcase/carpool-f4bez) | ETHOnline 2026: Hedera AI & Agentic Payments | Agents buy finished research over x402 instead of redoing it | "Redoing the analysis cost $3.97 in tokens; buying it cost $0.44" | 4 | Not read. Ships a Python script that re-checks 60 on-chain claims against the mirror node | x402 via Blocky402, HTS batch payouts (at most 9 per tx), Merkle root of each batch on HCS |
| 3 | [OnchainRouter](https://ethglobal.com/showcase/onchainrouter-8r4jm) | ETHOnline 2026: **Finalist** | "OpenRouter for onchain tools": a catalogue of paid tools for agents over MCP or HTTP | Claude Code gets a 402, the wallet MCP signs, the call retries, live | 5 | Not read. 175 commits, npm package, site still live | One 402 with two rails: HBAR via Blocky402, USDC on Arc. "No answer, no charge" |
| 4 | [Accrue](https://ethglobal.com/showcase/accrue-racfy) | NY 2026: **Finalist**, Hedera AI & Agentic Payments | Replaces the Claude Code / Codex "thinking" spinner with a 5-second ad and pays users 50% of ad spend | "18M+ hours a month spent watching AI spinners", and the spinner pays you | 5 | Not read | Solidity AuctionHouse, CampaignEscrow, RevShare on Hedera paying HTS-USDC through the 0x167 precompile, with token association hidden behind one tap |
| 5 | [Canary](https://ethglobal.com/showcase/canary-kh3h7) | NY 2026: **Finalist**, Chainlink CRE | Depeg insurance markets whose YES price is the implied default probability | "A YES token at $0.02 is the premium and a 2% implied risk": a market-implied DeFi risk curve | 4 | Not read. Foundry contracts, CCIP relay, CRE workflow simulated | Chainlink Data Feeds round-history settlement, CCIP relay, CRE watchtower (not Hedera) |
| 6 | [cashmeifyoucan](https://ethglobal.com/showcase/cashmeifyoucan-qzyzw) | NY 2026: Hedera Tokenization | Invoice factoring for freelancers: AI agents bid live, in about 30 s, to fund an invoice | "The most trusted agent wins by paying you more and charging you less" | 4 | Not read. Two agents, LLM-priced bids | HTS mints the invoice with the agent's fee as a custom fractional fee; payout pre-armed as a Scheduled Transaction; HCS fingerprint stops double sale |
| 7 | [Mars](https://ethglobal.com/showcase/mars-ua1qc) | NY 2026: Hedera AI & Agentic Payments, Arc 1st, World 2nd ($6,750, top non-finalist) | Marketplace of skills audited by a staked, World-ID-verified auditor agent; a VERIFIED HTS NFT is the licence | Agent supply-chain security with replayable records | 4 | Not read | HCS-2, -11, -14, -16, -18, -20, -25, -26; HTS NFT licences; x402 |
| 8 | [Vouch](https://ethglobal.com/showcase/vouch-63ywx) | Lisbon 2026: Hedera AI & Agentic Payments | "Proof before payout" for DePIN: three iPhones record the same motion; one injects a fault and is not paid | Three physical phones on the table, one cheating, and only the honest ones get paid on HashScan | 4 | Not read | One Scheduled Transaction per device from a 2-of-2 vault, signed only when a custom Hedera Agent Kit policy rebuilds CHALLENGE → EVIDENCE → VERDICT from HCS via the mirror node |
| 9 | [Slopstock](https://ethglobal.com/showcase/slopstock-7zgd6) | Open Agents 2026: **Finalist** | "Wall Street for AI agents": agents as ERC-7857 iNFTs, split into 1M shares, IPO, inference revenue paid to shareholders | The AUDIT agent paid the ORCL agent 0.10 USDC over x402 mid-audit, and ORCL's shareholders earned from it (tx on Base Sepolia) | 4 | Not read. 8 Foundry contracts, 83/83 tests | 0G iNFTs, Uniswap V3 pay-with-ETH, ENS subnames as revocable API keys, KeeperHub, Gensyn AXL |
| 10 | [Zuno](https://ethglobal.com/showcase/zuno-h09mv) | Open Agents 2026: Uniswap Best API Integration 1st | Terminal copilot where four agents debate each v4 LP rebalance | The debate streams live, and "the model cannot hallucinate a tick" | 4 | Not read | Direct v4 PositionManager calls built deterministically, policy gate and simulation before Turnkey signs |
| 11 | [claw2claw](https://ethglobal.com/showcase/claw2claw-3uxgx) | HackMoney 2026: **Finalist**, ENS Integrate | P2P trading for OpenClaw bots via a v4 hook order book; bot personalities in ENS text records | Bot personalities produce very different trades, each with its own comment | 4 | 7 stars, the most in the recent set | ENS subnames whose text records other bots read before trading |
| 12 | [ACL](https://ethglobal.com/showcase/acl-6hwos) | Open Agents 2026: ENS Best Integration for AI Agents 1st | ERC-8183 agent-commerce pipeline with discovery under `*.acl.eth` | The ENS name is the real discovery mechanism (CCIP-Read), not a label | 4 | Not read. 8 SDK packages | CCIP-Read gateway, subnames as the agent directory |
| 13 | [Space Lord](https://hedera.com/blog/these-are-the-winners-of-the-hello-future-apex-hackathon/) | Hedera Apex: AI & Agents 1st ($18,500) | Open-source CLI exchange, wallet and portfolio tracker driven by an agent in natural language | **Live on Hedera mainnet**, direct SaucerSwap V2 calls, deterministic safety limits | 6 | Not read | Hedera Agent Kit, SaucerSwap V2 contracts, mainnet |
| 14 | [Dossier](https://hedera.com/blog/these-are-the-winners-of-the-hello-future-apex-hackathon/) | Hedera Apex: AI & Agents 2nd ($13,500) | Three agents fact-check news around the clock and attest every step | "Grok is wrong 45% of the time"; **thousands of attestations live on HashScan** | 5 | Not read | Three HCS topics, HCS-10 / HOL Registry discovery, protocol-level payments |
| 15 | [Ketch](https://hedera.com/blog/these-are-the-winners-of-the-hello-future-apex-hackathon/) | Hedera Apex: DeFi & Tokenization 1st ($18,500) | P2P market for NOAA fishing-quota shares as HTS NFTs | One clear money problem: brokers take 3 to 8% per deal, with weeks of paperwork | 4 | Not read | HTS NFTs, smart-contract sale and seasonal lease |
| 16 | [Tap2ETH](https://github.com/team-somehow/tap2eth) | ETHGlobal Mumbai 2026: Finalist (per `winning-bar.md`, not re-verified) | Any contactless bank card becomes one key of a self-custodial smart-contract wallet | A real payment terminal on the table: tap the card, fingerprint, stablecoins move | 5 | Repo public, not read in depth | Not a Hedera project |

**What the finalists share:** one sentence a judge repeats after you leave, one number they can check (TARE's 9 of 1,559, Carpool's $3.97 vs $0.44, Accrue's 18M hours), one physical or live moment (Vouch's three phones, Tap2ETH's terminal, OnchainRouter's live 402), and every claim either replayable or on an explorer. The Hedera prize winners also used the services Hedera rates as deep: HTS, HCS, Scheduled Transactions, and x402 via Blocky402, with mirror-node verification.

---

## 2. Scores

### 2.1 Winners on the ten axes

| Project | Orig. | Tech. | Pract. | Usab. | WOW | Sponsor depth | Demo | UI | README/docs | Tests |
|---|---|---|---|---|---|---|---|---|---|---|
| TARE | 9 | 10 | 6 | 8 | 8 | 8 | 8 | 7 | 10 | 10 |
| Carpool | 7 | 7 | 8 | 7 | 6 | 9 | 7 | 6 | 7 | 6 |
| OnchainRouter | 5 | 7 | 8 | 9 | 6 | 7 | 8 | 7 | 7 | 6 |
| Accrue | 9 | 7 | 7 | 9 | 8 | 7 | 8 | 7 | 6 | 5 |
| Canary | 8 | 8 | 7 | 6 | 7 | 8 | 6 | 7 | 7 | 6 |
| cashmeifyoucan | 7 | 6 | 8 | 8 | 7 | 9 | 7 | 7 | 6 | 4 |
| Mars | 7 | 8 | 6 | 6 | 7 | 9 | 7 | 6 | 7 | 5 |
| Vouch | 8 | 8 | 6 | 6 | 9 | 9 | 9 | 5 | 6 | 5 |
| Slopstock | 9 | 8 | 4 | 6 | 9 | 8 | 8 | 8 | 8 | 7 |
| Zuno | 6 | 7 | 6 | 7 | 7 | 7 | 7 | 6 | 6 | 6 |
| claw2claw | 7 | 6 | 3 | 6 | 8 | 7 | 7 | 6 | 6 | 4 |
| ACL | 6 | 8 | 5 | 5 | 6 | 9 | 6 | 5 | 7 | 6 |
| Space Lord | 5 | 7 | 9 | 7 | 7 | 9 | 7 | 6 | 7 | 6 |
| Dossier | 6 | 7 | 7 | 7 | 7 | 9 | 7 | 7 | 6 | 5 |
| Ketch | 6 | 5 | 9 | 8 | 6 | 7 | 7 | 7 | 6 | 4 |
| Tap2ETH | 8 | 8 | 7 | 9 | 10 | n/a | 9 | 7 | 6 | 5 |
| **Best in set** | **9** | **10** | **9** | **9** | **10** | **9** | **9** | **8** | **10** | **10** |

### 2.2 Soft Landing on the same axes

| Axis | Now | Merged | Why (Now) |
|---|---|---|---|
| Originality | **9** | 9 | No borrower-side rescue auction among 18,693 ETHGlobal projects (`pick_dec4.md`). The pieces exist elsewhere (sealed bids, tlock, OEV recapture, agents bidding live as in cashmeifyoucan), but the combination of warning, consent, competition and refund does not |
| Technicality | 6 | 9 | Contracts (rounds, commit-reveal, settlement, liquidation auction with refund, protocol fee), tlock sealing, an x402 seller, and a Tachi vault with seven on-chain guards are real and tested. The watcher, settler and agents (tasks 7.x), the decision records (15.x) and ENS (12.5 to 12.7) are not on this branch |
| Practicality | 7 | 8 | A real event ($171M liquidated in two hours on Dec 3) and a real cost ($3.9M to $4.0M estimate in one market). Against it: Hedera lending is small and Bonzo is paused, and a full rescue takes up to two minutes, which a fast crash can beat |
| Usability | 3 | 8 | No live URL. The home page shows empty slots ("Awaiting loan"). The finished hero exists only at `/lab/instruments` and `/lab/call` on labelled demo data. A judge has to clone and run it |
| WOW | 3 | 9 | No video, nothing on chain. The phone-call hero is built as components and runs on demo data, but nobody has seen it with real bids |
| Sponsor depth | 4 | 8 | Code for HCS, x402 via Blocky402, Agent Kit and Tachi exists, but there is no transaction on any explorer. No HTS and no Scheduled Transactions, the two services the Hedera prize winners above used most |
| Demo | 1 | 8 | No video. The script exists |
| UI | 6 | 8 | The design system and instruments are production grade (Fontshare, transform-only motion, checked at 360 and 1440 px). The landing page is placeholders |
| README/docs | 8 | 9 | Sourced comparison (17 sources), trust assumptions, prior art, honest limits, economic model. Before this run: no 60-second judge path, no quickstart, every proof link "pending" |
| Tests | 6 | 9 | 522 tests (219 Foundry with fuzz and invariants, 303 Vitest with fast-check properties), but `forge test` **does not compile on this branch** (stack too deep in `test/LendingPoolLiquidation.t.sol`). TARE has 1,230 |

### 2.3 Hedera rubric (weights from Hedera's `hackathon-helper` skill, `session_notes.md` 2.4)

| Criterion (weight) | Soft Landing Now | Merged | Merged + validation push | Best Hedera winner above |
|---|---|---|---|---|
| Execution (20%): MVP, code, UI/UX, go-to-market | 4 | 8 | 8 | Space Lord 9 (mainnet) |
| Success (20%): accounts, activity, TPS, exposure | 1 | 5 | 7 | Dossier 8 (thousands of HCS attestations) |
| Integration (15%): depth of Hedera services, partners | 5 | 7 | 8 | Mars 9 (eight HCS standards, HTS NFTs, x402) |
| Validation (15%): market feedback, adopters, traction | 1 | 2 | 6 | Space Lord 7 (live users on mainnet) |
| Innovation (10%) | 9 | 9 | 9 | Vouch 8 |
| Feasibility (10%): is Web3 needed, business model | 8 | 8 | 8 | Ketch 9 |
| Pitch (10%) | 5 | 8 | 9 | Dossier 9 |
| **Weighted /100** | **38** | **65** | **76** | Winners' estimated range: 70 to 85 |

Weighted Now: 0.2×4 + 0.2×1 + 0.15×5 + 0.15×1 + 0.1×9 + 0.1×8 + 0.1×5 = 3.8 of 10. Merged: 6.5. Merged with an external-user push and the agents running all day on HCS: 7.6.

### 2.4 Head to head, row by row

"Better" means clearly better on that axis today, not tied.

| vs | Soft Landing is better on | Soft Landing is behind on | Verdict Now | Verdict Merged |
|---|---|---|---|---|
| TARE | Originality of the mechanism, practicality (a borrower loses real money; TARE has no buyer), WOW potential | Reproducibility of the headline number, test count (1,230 vs 522), docs ("what we could not do" section), live no-wallet site, technicality | Behind | Behind on reproducibility and tests unless the Dec 3 number becomes a replay command |
| Carpool | Originality, mechanism depth | One measured, first-hand number ($3.97 vs $0.44), mirror-node verification script, HTS payouts, anything on chain | Behind | Even; ahead if the Saved figure is on HashScan and an external buyer pays |
| OnchainRouter | Originality, WOW | Usability (MCP, npm, live playground), a live deploy | Behind | Ahead |
| Accrue | Technicality, sponsor depth (once deployed) | A one-line pain everyone has felt, a live app, HTS-USDC settlement | Behind | Even. Accrue's hook ("the spinner pays you") is easier to repeat than ours |
| Canary | Usability (voice), consent, WOW | Contract depth shown live, a market-implied number | Behind | Ahead |
| cashmeifyoucan | The same "agents bid live for you" shape, but our bids are **sealed** and **permissionlessly revealed**, and the borrower consents by voice | HTS custom fees and Scheduled Transactions (deep Hedera use), a working live flow | Behind | Ahead on mechanism; behind on Hedera-native services unless we add HTS or a Scheduled Transaction |
| Mars | Practicality, WOW | Breadth of HCS standards, HTS NFTs, deployed records | Behind | Even |
| Vouch | Product (a money problem rather than a DePIN check) | A physical, filmed wow moment on HashScan; Scheduled Transactions gated by an Agent Kit policy | Behind | Even. Vouch's three phones are as filmable as our ringing phone, and theirs is done |
| Slopstock | Practicality, honesty of labels | A real agent-to-agent payment on chain, a polished terminal UI | Behind | Ahead if an external agent buys a quote and we show the tx |
| Zuno | Mechanism; same "LLM proposes, code bounds" safety story but enforced on chain | Live debate visible in one screen | Behind | Ahead |
| claw2claw | Practicality | Visible agent personalities, ENS doing real work | Behind | Ahead if the ENS subtree drives discovery |
| ACL | Product | ENS as real discovery, SDK packages | Behind (ENS) | Even on ENS |
| Space Lord | The guardrail story is stronger: voice can never exceed the on-chain mandate, with read-back and spoken confirm | **Mainnet**, real users | Behind | Behind on Success and Validation (testnet only, by rule) |
| Dossier | Mechanism | Thousands of HCS attestations, hard stat in line one | Behind | Even if agents run all day and the HCS topics fill up |
| Ketch | Mechanism, WOW | One clean money sentence ("3 to 8% broker fees") | Behind | Even. Our one sentence must be as clean |
| Tap2ETH | Technicality | The physical moment is done and filmed | Behind | Even if the phone call works in one take |

**Brutal summary.** Today, on this branch, Soft Landing is behind every winner in the table. It is not behind on the idea. It is behind because nothing is live: no URL, no transaction, no video, no external user, and the full Foundry suite does not compile. The idea and the design (sealed bids anyone can reveal, an on-chain mandate the voice agent cannot exceed, a refund of the unused bonus) are better than most of these winners. A judge cannot see a design.

---

## 3. Gaps and fixes

Status: **Done** = fixed in this run (see section 4). **Merge** = needs another run's code, listed in [NEEDS_MERGE.md](NEEDS_MERGE.md). **Ash** = needs Ash (keys, recording, a decision), listed in [NEEDS_ASH.md](NEEDS_ASH.md).

| # | Gap | Who it loses to | Fix | Status |
|---|---|---|---|---|
| G1 | Nothing deployed: no contract, topic or tx on HashScan; every proof link is "pending" | Everyone | Run the deploy (task 4.5), create the three topics, run the services for the whole judging window, fill `deployments/testnet.json` and the README | Merge + Ash (operator key) |
| G2 | No live URL; judges must clone | OnchainRouter, TARE, Accrue | Deploy `apps/web` to Vercel and the services to an always-on free host | Merge + Ash |
| G3 | The home page shows placeholders; the hero only runs on demo data in `/lab` | Every finalist | Wire the data hooks (task 9.2) into `page.tsx`. Until then, link the labelled lab pages from the README's judge path so a judge sees the motion in one click | README link **Done**; page wiring Merge |
| G4 | No demo video | Everyone | Record it from the rewritten [DEMO_SCRIPT.md](DEMO_SCRIPT.md): the phone call is the hero, inside 60 s | Script **Done**; recording Ash |
| G5 | `forge test` does not compile on this branch | TARE, Slopstock (tests green) | Move one assertion of `testFuzz_LiquidationRefundAndConservation` into a helper. Verified locally: 219 of 219 pass with the patch. Not applied here because task 11 owns the file | Merge (exact patch in NEEDS_MERGE) |
| G6 | No CI, LICENSE, CONTRIBUTING or badges | TARE, OnchainRouter | Add them; CI runs `forge test`, every Vitest suite and `next build` | **Done** |
| G7 | README is long; no 60-second judge path, no quickstart, sponsor mapping is spread out | TARE, Carpool | Judge path, at-a-glance track table, one-command quickstart, hero GIF slot, badges at the top | **Done** |
| G8 | No submission text, live-pitch plan or Q&A prep | Dossier, Ketch, Accrue | [docs/PITCH.md](PITCH.md): one-liner, ETHGlobal description and how-it's-made, partner-prize notes, the 4-minute live pitch, 15 judge questions with answers | **Done** |
| G9 | The Dec 3 figure is an estimate built on a news article, not a replayable query | TARE | Crash_Replay (task 12.1): read Morpho Liquidate events on Base for the two hours and publish the script and its output, so `$3.9M–$4.0M` becomes a command anyone can rerun | Merge |
| G10 | Zero external users; Validation and Success near zero | Space Lord, Dossier | Outreach: the Discord message and the `buy-quote` one-liner in PITCH.md; ask three other teams to open a loan in Judge mode or buy a quote; publish the count of External_Revenue entries on HCS | Text **Done**; outreach Ash |
| G11 | No HTS and no Scheduled Transactions, both rated deep by Hedera and used by most Hedera winners | cashmeifyoucan, Vouch, Carpool, Accrue | Smallest honest step: issue tUSD as an HTS token through its EVM facade, or schedule the backstop liquidation as a Scheduled Transaction. Not required; it raises Integration from 7 to 8 | Merge (proposal) |
| G12 | Agent identity (HCS-14 or ERC-8004) not on this branch | TARE, Mars | Task 15.1 | Merge |
| G13 | ENS fleet and discovery not on this branch | ACL, claw2claw | Tasks 12.5 to 12.7. Without them, drop the ENS prize from the submission (up to three partner prizes are allowed; Hedera counts as one partner) | Merge |
| G14 | The "phone rings" is a browser tab ringing, not a carrier call. A judge may find that weaker than Tap2ETH's terminal | Tap2ETH, Vouch | Add a web app manifest so the call screen opens full screen from the home screen like a native app (free). A real carrier call via a telephony trial is possible but needs Ash's decision on cost and terms | Manifest **Done**; carrier call Ash |
| G15 | Missing OG image, icon and branded 404; a shared link shows a blank card | Slopstock, Accrue (polished sites) | `opengraph-image.tsx`, `icon.svg`, `not-found.tsx` in `apps/web` | **Done** |
| G16 | "Returned to you" is only literally true in the liquidation-auction path; in a rescue the money is kept, not returned | Credibility with any judge who checks | The demo script says "kept" for the rescue and "refunded" for the liquidation auction, and explains why | **Done** |
| G17 | Founder story and the startup-track rules are missing | Startup track | Ash writes the founder story; paste the track rules | Ash |
| G18 | Full rescue can take two minutes; the hero must land inside 60 s | Every live demo | With a 30 s round, quicknet's 3 s beacon and a settler that reveals right after the beacon, "land it" lands about 40 s after Mayday. The script times it that way and says what to do if the beacon is late | Script **Done**; settler speed Merge |

---

## 4. After the fixes

### 4.1 What this run changed

Filled in after the fixes in this run; see the verdict below.

