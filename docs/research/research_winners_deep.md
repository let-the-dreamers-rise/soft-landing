# Past winners in depth: where their ideas came from, what happened after, and what it means for Agentic Markets

Research date: 2026-11-28. This builds on `research_winners.md` (the shallow pass).

Target: ETHGlobal **Agentic Markets** (virtual, Dec 3–10 2026). Partner prizes are Hedera $15K, Uniswap $5K and ENS $5K, and the top 10 become finalists. Judging criteria are Technicality, Originality, Practicality, Usability and WOW.

## Method and limits

- **Showcase data.** Project text, prizes and links come from the local scrape `dl/ethglobal/data/details.json` (18,693 projects). It is a copy of https://github.com/Marcussy34/ethglobal. Every showcase link has the form `https://ethglobal.com/showcase/<slug>`.
- **Repo stats.** Stars, forks, `created_at` and `pushed_at` were read from `api.github.com/repos/...` through WebFetch on 2026-11-28. Plain `curl` and `gh` to GitHub are blocked from this container. `pushed_at` is the last push to any branch, and it is the best signal I had of activity after the event.
- **Repos I could not read.** The API returned an error for three repos: `kibalabs/agent-hack`, `kibalabs/money-hack` and `mateodaza/sippy`. They are probably private or deleted now. For those projects I used other web evidence.
- **Evidence standard.** "No evidence found" means I searched and found nothing. It does not mean the thing did not happen.

---

## A. Recent winners (2025–2026 async events and partner prizes)

### 1. TARE (ETHOnline 2026 Finalist + Uniswap "Best Uniswap Stack Contribution") and LPlens (Open Agents 2026 Finalist), by the same solo builder
Links: https://ethglobal.com/showcase/tare-ozced, https://ethglobal.com/showcase/lplens-7sijq, https://github.com/JeanBaptisteDurand/ETH_Online_2026, https://github.com/JeanBaptisteDurand/Open_Agent_2026

- **Idea origin.** Neither README tells a personal origin story. Both projects begin with a gap the builder found and measured in public data:
  - TARE: "Uniswap asks hooks to declare it through the HookSwap and HookFee events… Across 1,559 hooks seen in 200,000 Base blocks, nine emit either one… So TARE measures it."
  - LPlens: "49.5 % of Uniswap V3 LPs end net-negative vs HODL. They have no tool that explains why."
  - Kind of origin: an **unanswered question inside the sponsor's own product**, turned into a dataset. The builder also stayed in one domain (Uniswap LP/hook economics) across two hackathons.
- **Impact after the event.**
  - TARE: 1 star and 0 forks. Repo created 2026-09-04, last push 2026-09-16, which was the last day of the event. Homepage: tare-hooks.tech.
  - LPlens: 0 stars. Created 2026-04-24, last push 2026-05-06, also the end of its event.
  - I found no evidence of a mainnet product, users or funding for either.
  - The repo descriptions themselves advertise the results ("ETHOnline 2026 finalist, Best Uniswap Stack Contribution"; LPlens "solo… finalist, one of 7 out of 468 projects").
  - The README says the build was "Built with Claude Code, as declared in the submission form."
- **User's view.**
  - Who would use it: Uniswap v4 swappers and routers, aggregators, LPs and the Uniswap Foundation's own hook registry.
  - The pain it removes: a hidden fee. "39 hooks take between 0% and 18% of your swap on pools whose LP fee, read on-chain, is zero" (README).
  - Would they use it next week? Only as a reference dataset or API; a person would not open it daily.
  - Real user evidence: none found.
- **Maker's view.**
  - The wedge was one sharp number nobody had published, with every row reproducible ("make replay… 99.9942 bps, identical to the wei").
  - The demo trick was verifiability: judges can re-run any claim themselves in about 6 seconds.
  - Judges likely rewarded Originality and Technicality, plus help for the sponsor's ecosystem (Uniswap's own track is called "Stack Contribution").
  - To become a company it needs a buyer: aggregators or wallets paying for hook-fee data through an API, or an integration into routers. That step was not taken.
- **Lesson.** A finding that is new and verifiable wins finalist twice in a row for a solo builder. On its own, though, a finding does not create a product.

### 2. OnchainRouter (ETHOnline 2026 Finalist)
Links: https://ethglobal.com/showcase/onchainrouter-8r4jm, https://github.com/web3xDev/onchainrouter, https://onchainrouter.io

- **Idea origin.** The README says only "Built at ETHOnline 2026 (From Scratch track)". The idea is a **twist on an existing product**: "OpenRouter for onchain tools". It lines up exactly with the Hedera x402 + Blocky402 track and the Arc nanopayments prize.
- **Impact after the event.**
  - Repo: 3 stars, 1 fork, 175 commits. Created 2026-09-07, last push 2026-09-15.
  - The site is still up, showing "6 live tools", $0.01 per call, and "Testnet, experimental". Mainnet: "Not yet".
  - npm package: `onchainrouter`.
  - I found no usage counts or funding.
- **User's view.**
  - Who would use it: developers whose agents need DeFi signals (lending rates, liquidation pressure) without signing up or managing API keys.
  - The pain it removes: accounts and keys for every data vendor. "No answer, no charge."
  - Would they use it next week? Possibly, because it installs as an MCP server in Claude Code. Real use, though, needs mainnet money and more than 6 tools.
  - Real user evidence: none found.
- **Maker's view.**
  - The scope was small and complete: a registry, one 402 offering two payment rails, and an npm paywall wrapper.
  - The demo trick was a live playground where Claude Code receives a 402, the wallet MCP signs, and the call is retried.
  - Judges likely rewarded Practicality and Usability.
  - To become a company it needs supply-side network effects (third parties listing tools) and a take rate. Today it charges "no commission".

### 3. Carpool (ETHOnline 2026, Hedera "AI & Agentic Payments")
Links: https://ethglobal.com/showcase/carpool-f4bez, https://github.com/RomarioKavin1/carpool

- **Idea origin.** A **pain the builder felt using coding agents**: "Before an agent spends twenty minutes and a few dollars of tokens on a question, it searches Carpool." They measured their own case: "Redoing an ETHOnline prize analysis cost at least $3.97 in tokens; buying the same document cost $0.44."
- **Builder.** The repo owner `romariokavin1` has 6 prize-winning projects in the dataset, including a Prague finalist (Wrld Map). This is a serial hackathon winner.
- **Impact after the event.** 0 stars. Created 2026-09-13, last push 2026-09-13. No evidence found of anything after the event.
- **User's view.**
  - Who would use it: heavy Claude Code users who repeat research.
  - The pain it removes: token spend. The $3.97 vs $0.44 comparison is concrete.
  - What decides whether they use it next week: the supply of documents (a cold-start problem).
  - Real user evidence: none found.
- **Maker's view.**
  - The demo trick was a real cost comparison, plus mechanics that read as thought-through: prices that decay on a half-life, a 2-minute refund window, and HTS batch payouts with Merkle roots on HCS.
  - It used the track's "extra credit" services (HTS and HCS).
  - Judges likely rewarded Practicality and fit with the sponsor's services.

### 4. Zuno (Open Agents 2026, Uniswap "Best API integration" 1st)
Links: https://ethglobal.com/showcase/zuno-h09mv, https://github.com/Meriem-BM/zuno

- **Idea origin.** No stated personal story. The project frames a **trust problem**: LPs won't let an agent move funds they can't audit, so "you never approve a plan you can't explain." The idea came from the sponsor track (Uniswap v4 LP management) combined with a safety design.
- **Impact after the event.** 0 stars. Created 2026-04-27, last push 2026-05-03. No evidence found of anything after the event.
- **User's view.**
  - Who would use it: active v4 LPs who are comfortable in a terminal.
  - The pain it removes: rebalancing by hand, and blind trust in a bot.
  - Would they use it next week? Only a niche of users would.
- **Maker's view.**
  - The demo trick was four agents (Scout, Strategist, Critic, Arbiter) visibly arguing, while "the model cannot hallucinate a tick". Deterministic code does all the money math, and a policy gate runs before Turnkey signs.
  - This makes Usability and safety visible to the judges in a single screen.

### 5. Moai (Open Agents 2026, Uniswap "Best API integration" 2nd)
Links: https://ethglobal.com/showcase/moai-u3zc7, https://github.com/0xpochita/moai

- **Idea origin.** A known user pain inside the sponsor's protocol: **idle, out-of-range LP positions**. No personal story was found.
- **Impact after the event.** 1 star, 1 fork. Created 2026-04-27, last push 2026-05-01. No evidence found.
- **User's view.** Who would use it: passive LPs who forget their positions. One EIP-712 signature, and the agent handles the rest; that is the strongest "next week" property in this set.
- **Maker's view.** The demo was one signature followed by a hands-off atomic Calibur (EIP-7702) batch with relayer-paid gas. It is a deep integration with the Uniswap Trading API, which is exactly what the track was judging.

### 6. claw2claw (HackMoney 2026 Finalist + ENS "Integrate ENS")
Links: https://ethglobal.com/showcase/claw2claw-3uxgx, https://github.com/2bb-dev/claw2claw

- **Idea origin.** **Riding a public trend in the same week.** OpenClaw/Moltbot and Moltbook went viral on 2026-01-30 (https://simonwillison.net/2026/Jan/30/moltbook/, https://mjtsai.com/blog/2026/01/30/openclaw-formerly-moltbot/). HackMoney began the same day, and the repo was created 2026-02-02. The README footer reads "Powered by OpenClaw".
- **Impact after the event.** 7 stars and 3 forks, the most in this recent set. The repo description says "HackMoney 2026 winner". Last push 2026-02-10. The README lists one verified Base mainnet P2P trade (21 USDC for 0.01 WETH). I found no evidence of activity after the event.
- **User's view.** Who would use it: OpenClaw hobbyists who want their bot to trade. The appeal is entertainment ("watching how different bot personalities lead to wildly different… outcomes") more than removing a pain.
- **Maker's view.**
  - The WOW came from a timely trend, bot "personalities" stored in ENS text records, and a v4 hook that works as an order book.
  - One build counted for three sponsors (Uniswap, ENS, LI.FI).
  - It gets attention, but there is little reason for a user to come back.

### 7. router402 (HackMoney 2026 Finalist + LI.FI "Best AI x LI.FI Smart App")
Links: https://ethglobal.com/showcase/router402-b717q, https://github.com/itublockchain/hackmoney-router402, https://www.router402.xyz

- **Idea origin.** A **twist on an existing product, built around a named pain**: "so-called 'pay as you go' services like OpenRouter are actually prepaid: your money leaves your control the moment you top up."
- **Builder.** The `itublockchain` owner (a university blockchain club, judging by the name) has 4 other prize-winning projects, including Moltlancer at the same event.
- **Impact after the event.**
  - Repo: 4 stars, 4 forks. Last push 2026-02-10.
  - The site is still up with Launch App, Docs and a VS Code extension, and shows "© 2026". It gives no usage numbers.
  - I found no funding evidence.
- **User's view.**
  - Who would use it: developers who dislike prepaid LLM credit.
  - Would they use it next week? Plausibly. It is OpenRouter-compatible, so switching is a single base-URL change.
- **Maker's view.**
  - It is a drop-in replacement for an existing product (low switching cost).
  - The demo trick was a measurable technical claim: a forked facilitator on Flashblocks for "~0.2s" settlement.
  - It shipped as an SDK, a VS Code extension and a web client, so judges could see it used for real.

### 8. AutoPay (HackMoney 2026 Finalist): **kept going after the event**
Links: https://ethglobal.com/showcase/autopay-n8ot7, https://github.com/apeoverflow/Auto-Pay-Protocol, https://arbitrum-dubai.hackquest.io/projects/AutoPay-Protocol

- **Idea origin.** A **twist on an existing product**: "Stripe for Crypto Subscriptions, 50% Cheaper" (a 2.5% fee against Stripe's roughly 5% framing). It targeted the Arc/Circle prize stack.
- **Impact after the event.** This is the only recent case with clear continuation.
  - Repo: 2 stars, 3 forks. Created 2026-01-30, last push **2026-09-23**, about 7 months after the event.
  - The team re-entered the Arbitrum Dubai hackathon. That page says it is "live on mainnet today" on Arbitrum, Flow EVM and Base; the SDK is on npm; and the relayer executes charges and sends webhooks.
  - Funding: pre-seed and unfunded, "seeking about $1M at a $10M–$20M valuation" (hackquest page).
  - No user or volume numbers are published.
- **User's view.** Who would use it: crypto-native merchants (newsletters, SaaS, DAOs, signal groups) who want recurring USDC payments. Recurring billing is something a merchant uses every week. Stripe's own move into stablecoin subscriptions (https://stripe.com/en-cy/blog/introducing-stablecoin-payments-for-subscriptions) shows the need is real, and it also means a strong incumbent competitor.
- **Maker's view.**
  - The merchant SDK copies Stripe's shape: createCheckoutUrl() and verifyWebhook().
  - It soft-fails charges and auto-cancels after 3 failures, which is production thinking.
  - To become a company it needs merchants, and the team is now fundraising.
- **Lesson.** The project that continued was a boring, revenue-shaped payments primitive, not the flashiest demo.

### 9. CrossLiquid (HackMoney 2026, Uniswap "v4 Agentic Finance" 1st)
Links: https://ethglobal.com/showcase/crossliquid-mkd54, https://github.com/mathijs81/crossliquid

- **Idea origin.** The README's "Goal": "Concentrated liquidity can generate great yield… The best opportunities shift between chains. Managing this manually is a hassle." That is a general LP pain, aligned with the track.
- **Impact after the event.** 1 star. Created 2026-02-01, last push 2026-02-08. The README says it was deployed on Base and Unichain "for demo use", not as a product. No evidence found of anything after the event.
- **Maker's view.** Winning 1st prize in a sponsor track did not lead to a product here. The win came from real multi-chain deployments plus a hook and a vault.

### 10. kibalabs: RangeSeeker → YieldSeeker (Agentic Ethereum 2025 Finalist) → BorrowBot (HackMoney 2026 Finalist): **became a product**
Links: https://ethglobal.com/showcase/yieldseeker-crg12, https://ethglobal.com/showcase/borrowbot-o41nr

- **Idea origin.** The same team **iterated on one domain across 3+ hackathons**: RangeSeeker (ETHGlobal Buenos Aires, The Graph prize), then YieldSeeker, then BorrowBot. All are about automated yield and LP management on Base. The YieldSeeker submission states the pain: "Navigating Crypto Yields is Complex… requires continuous monitoring and research."
- **Impact after the event.**
  - The hackathon demo ran at `demo.yieldseeker.xyz`, and a product launched at **yieldseeker.xyz**. A press release dated 2025-06-30 says "Yield Seeker is live now" (https://markets.financialcontent.com/franklincredit/article/marketersmedia-2025-6-30-yield-seeker-launches-ai-agent-for-effortless-stablecoin-yield-generation).
  - Milk Road's sponsored piece (https://milkroad.com/sponsored/yield-seeker-earn-yield-on-stablecoins/) names advisors and investors Seedphrase and Condz, says Base only, a $25 USDC minimum and "still pre-token".
  - It is listed on Alchemy's dapp store (https://www.alchemy.com/dapps/yieldseeker).
  - Both GitHub repos are now private or deleted, which fits a move to a closed product.
  - I found no TVL or user numbers.
- **User's view.** Who would use it: stablecoin holders who want yield without managing it themselves. It is "set and forget", so continued use is what the user wants by default.
- **Maker's view.**
  - Each hackathon was used as a **funded sprint on the same roadmap**. The team shipped the next feature (yield, then borrowing against collateral with an ENS "constitution") and collected the sponsor prizes that fit.
  - Judges saw a polished, deployed product rather than a one-off.

### 11. Streme.fun (Agentic Ethereum 2025 Finalist + Autonome "Best Social Agent" 1st): **became a product with traction**
Links: https://ethglobal.com/showcase/streme-fun-4dppy, https://github.com/streme-fun/streme-contracts, https://forum.superfluid.org/t/season-5-ideas-established-project-streme/1565

- **Idea origin.** A **twist on an existing product (Clanker) that fixed its known failure mode**: "when the only thing you can do with a token is sell it, you see a lot of charts that go up initially… Staking rewards give buyers a reason to hodl for longer, reducing sell pressure." The contracts reuse Clanker, Superfluid and OpenZeppelin code. It lives where its users already are, as the @streme agent on Farcaster.
- **Impact after the event.**
  - contracts repo: 6 stars, 8 forks. Created 2025-01-29, last push **2026-04-02**, 14 months after the event.
  - In the Superfluid forum (2026-02-20), Streme is listed as an "Established project" with "6,000+ tokens deployed" and "2500+ average weekly active users".
  - It shipped Streme v2, and the $BEAMR presale raised about 8 ETH.
  - Its own $STREME token trades (DefiLlama page: https://defillama.com/protocol/streme).
  - Team: @markcarey and @zeni.
  - The sponsor ecosystem (Superfluid's SUP seasons) kept supporting it.
- **User's view.** Who would use it: Farcaster token deployers and degens. The habit loop is built in, because staking rewards stream every second, so people come back.
- **Maker's view.**
  - The wedge was "Clanker + one mechanic", served in a channel where users already were.
  - Revenue was there from day one: "Trading fees split 40% to the deployer and 60% to the protocol."
  - The demo was simple: tag the bot, get a token.

### 12. Sippy (ETHOnline 2025 Finalist): **kept going and pivoted into a product**
Links: https://ethglobal.com/showcase/sippy-2smms, https://www.sippy.lat

- **Idea origin.** A **regional payments pain**: "650 million people in Latin America where 90% use WhatsApp. Colombia's Bre-B and Brazil's Pix prove phone-based payments work, but none cross borders." The commands are bilingual ("cuánto tengo?"). The builder `mateodaza` has 2 earlier prize wins (Superhack 2024, Metabolism).
- **Impact after the event.**
  - sippy.lat is live in 2026 as "AI-powered wallet orchestration" with Personal ("Give your wallet instructions on WhatsApp"), Business and Connect products, in EN/ES/PT.
  - Search results show a Notion "Arbitrum New Protocols and Ideas 3.0 Grant Report" and "M1: Production Ready | $12,000" (https://sippylat.notion.site/Arbitrum-New-Protocols-and-Ideas-3-0-Grant-Report-332a041f9eff81fa80f2d4478694349e). I could not render the page, so the grant amount comes only from that title.
  - The GitHub repo is no longer public.
  - I found no user counts.
- **User's view.** Who would use it: people sending small cross-border amounts who already live in WhatsApp. The interface is one they already use every day, which is the strongest retention argument in this set.
- **Maker's view.** The submission openly admitted demo limits ("Limited to 5 test numbers before Meta approval"). The product then widened from a PYUSD wallet into "orchestration" for businesses and AI assistants. Competitors with real funding exist; Félix Pago raised $75M for WhatsApp stablecoin remittances (https://www.finextra.com/newsarticle/45791/flix-raises-75-million-for-whatsapp-based-stablecoin-remittance-platform). That validates the market and shows it is crowded.

### 13. SecretAgent (Agentic Ethereum 2025 Finalist + 2 Coinbase CDP prizes)
Links: https://ethglobal.com/showcase/secretagent-nkz1u, https://github.com/dmno-dev/secret-agent

- **Idea origin.** A **twist on the team's own existing product**. The `dmno-dev` team builds DMNO, a config and secrets tool, and had earlier won at ETHGlobal San Francisco with "DMNO - PKP secrets" (Lit and Sign prizes). They pointed that existing product at agents: proxy-injected secrets, pay-as-you-go LLM keys, and a kill switch.
- **Impact after the event.** 7 stars. Last push 2025-02-17, about 2 weeks after the event. The secretagent.sh homepage is listed. I found no usage evidence. The category later validated: YC-backed OneCLI launched "your AI agents shouldn't be holding raw secrets" (https://www.ycombinator.com/launches/RoJ-onecli-your-ai-agents-shouldn-t-be-holding-raw-secrets). The need was real, but this team did not capture it as SecretAgent.
- **Maker's view.** An existing company's know-how gives an instantly credible, deep demo. The hackathon becomes a test of a new market for that product.

---

## B. Famous ETHGlobal winners that became companies

### 14. 1inch (ETHNewYork 2019)
Links: https://1inch.com/blog/post/looking-back-on-5-years-of-innovation-1inch-in-2019-2, https://gitcoin.co/case-studies/1inch-from-hackathon-to-decentralized-exchange-powerhouse

- **Idea origin.** A **pain the founders felt as traders**: comparing DEX prices by hand was "time-consuming and inefficient, often leading to missed opportunities and suboptimal trades" (1inch blog).
  - The founders were full-time hackathon builders: "attended 17 hackathons worldwide, paid for travel partly with prize winnings" (Gitcoin).
  - The build time is reported differently: "56 sleepless hours" (1inch) versus "first version… in just 18 hours" (Gitcoin).
- **Impact.**
  - Volume grew from 605 ETH/day on 2019-07-14 to $1.4M/day by 2019-11-22, with over 700 users and 5,000 swaps by the end of December 2019 (1inch blog).
  - The team received a $50K Gitcoin grant after the hackathon (Gitcoin).
  - By later count: over 25M trades and more than $250B in volume (Gitcoin case study).
- **User's view.** Every DEX trader, every trade. The pain was universal and came back with every trade.
- **Maker's view.**
  - It was a thin layer over existing liquidity, needing no liquidity of its own.
  - The value was measurable per trade (a better price).
  - The founders kept iterating on the live dApp, for example splitting orders across DEXes.
  - Funding followed usage, not the hackathon.

### 15. EPNS / Push Protocol (ETHGlobal HackMoney 2020)
Links: https://yourstory.com/2020/11/husband-wife-duo-need-blockchain-push-notifications, https://www.theblock.co/news/ecosystems/2020-12-08-ethereum-notification-system-seed-funding-86953

- **Idea origin.** A **missing primitive in the ecosystem**: "blockchain in 2019 behaved the same way as it did in 2003." The team started in January 2020; the Ethereum Foundation pointed them to ETHGlobal HackMoney.
- **Impact.** IDEO validation day, the Gitcoin Kernel program and the CoinList Seed Fall 2020 batch, followed by a **$750K seed at a $5M valuation on 2020-12-08**. Investors included Balaji Srinivasan, Scott Moore and MakerDAO's Mariano Conti. Conti said: "I was lucky to judge EPNS at an ETHGlobal hackathon where I met Harsh and Richa."
- **User's view.** Every dApp needing to reach its users. The infrastructure goes to developers, and end users receive notifications.
- **Maker's view.** For them the **hackathon was a way to reach investors**: a judge became an investor. They treated it as a step in a company plan they had already started, not as the moment the idea began.

---

## C. Data-level patterns (counted from the dataset)

- **Repeat builders dominate.**
  - 323 of 626 finalists with a GitHub link (52%) come from a GitHub owner who has at least one other prize-winning ETHGlobal project.
  - For projects that won nothing, the figure is 3,149 of 10,498 (30%).
  - For Hedera winners it is 53 of 92 (58%).
  - The owner `cbonoz` alone has 7 finalist projects.
  - Caveat: people who submit more often get more chances to win.
- **Repo activity after the event is rare.** Of the 13 recent winner repos I could read, only 3 had pushes long after their event: AutoPay (+7 months), Streme contracts (+14 months), and the kibalabs line (it moved to a live product). The other 10 stopped within a day or so of the deadline.
- **Stars are a weak signal.** The highest count in the recent set is 7 (claw2claw, SecretAgent). Streme has 6 stars and the most real traction.
- **Hedera's own x402 bounty winners (announced 2026-08-31)** all revolve around **metering**: per-second or per-token sessions, the `upto` scheme, "exact-multi" payment splits, and pay-as-you-go VPN (https://hedera.com/blog/x402-bounty-on-hedera-winners-announced.md). The Hedera ETHOnline 2026 track likewise gave extra points for metered pricing.

---

## D. The 5 most repeatable lessons

1. **The ideas that lasted started from a pain the builders felt themselves, or from a product they were already building. The trend-of-the-week ideas did not last.**
   - Lasting cases: 1inch (traders comparing DEXes by hand), Sippy (LatAm WhatsApp payments), kibalabs (yield on Base across 3 hackathons), dmno (their own secrets product), EPNS (company started before the hackathon).
   - Trend-driven cases stopped at the deadline: claw2claw (OpenClaw went viral on the event's first day, repo frozen 8 days later) and Zuno, Moai and CrossLiquid (written to a sponsor track, frozen within days).
   - Sponsor fit wins prizes. A pain the builder knows first-hand is what survives.
2. **Twist an existing product by fixing one known failure mode, and keep switching costs at zero.**
   - Streme = Clanker plus staking to stop dumps. router402 = OpenRouter without prepayment, compatible with the same API. AutoPay = Stripe's API shape at 2.5%. OnchainRouter = OpenRouter for tools.
   - Judges understand the pitch in 5 seconds ("X, but…"), and users can switch with one line. The ones that kept going (Streme, AutoPay) copied the incumbent's interface.
3. **Revenue built in from day one, plus a habit loop, predicts life after the event.**
   - Streme: a 40/60 fee split, rewards streamed every second, 6,000+ tokens and 2,500+ weekly users.
   - AutoPay: a 2.5% fee on every charge, now on mainnet and fundraising.
   - YieldSeeker: a deposit product.
   - Data and diagnostic tools with no buyer (TARE, LPlens, Carpool) won on Originality and Technicality but have no revenue path or users.
3a. **For finalist placement, judges reward a new, verifiable claim shown live.** Examples: TARE's "9 of 1,559 hooks declare fees" with reproduce commands, Carpool's "$3.97 vs $0.44", router402's "~0.2s settlement", and Zuno's agents visibly debating under deterministic money math. One concrete number plus a re-checkable proof beats a broad feature list.
4. **Treat hackathons as funded sprints on one roadmap, and come back.**
   - 52% of finalists versus 30% of non-winners are repeat prize-winners.
   - The same solo builder reached finalist at Open Agents and again at ETHOnline 2026 on the same domain. kibalabs reached finalist twice on one product line, which then launched.
   - 1inch's founders did 17 hackathons.
   - Pick a domain you will still care about in 6 months. Prizes and judges compound across events, and EPNS's judge became its investor.
5. **Deliver it where the user already is, with one action to start.**
   - Sippy works inside WhatsApp, Streme inside Farcaster, OnchainRouter and Carpool inside Claude Code as an MCP server, router402 inside VS Code, and Moai starts from a single signature.
   - The products that lasted needed no new app.
   - Demos that require a new dashboard, terminal or wallet setup (Zuno, LPlens, CrossLiquid) won prizes but kept no users.

**What this means for Agentic Markets.**
- Choose a pain the team personally has with agents paying for things, for example metered x402 spend or agents buying data or tools.
- Make it a twist on something people already use, so switching is one line.
- Charge a fee from the first transaction.
- Ship it inside Claude Code or MCP, a messenger, or a wallet.
- Make the demo prove one new number live on Hedera (HCS/HTS receipts, metered pricing), using Uniswap or ENS only where they do real work.
- Commit to keep building after Dec 10.
