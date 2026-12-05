# ETHGlobal Agentic Markets: prize text, deadline and schedule (read Dec 1 2026)

## How this was read (important)
- ethglobal.com itself still refuses automated fetches: /events/agenticmarkets, /prizes, /prizes/{hedera,uniswap-foundation,ens,tachi}, /info/details, /info/rules and /apply all returned client errors. x.com is robots-blocked and web.archive.org is blocked.
- **Source used: https://ethglobal.vercel.app/events/agenticmarkets/prizes and /info/details**, read Dec 1 2026. This host surfaced in web search as an ETHGlobal page copy. It serves the same page structure as ethglobal.com and its content matches what the earlier pass read on Nov 27 (same sponsor list, same $ amounts, same "Dec 6, 12:00 pm EST" rule). **Not verified** as an official ETHGlobal deployment, and its freshness is unknown (no timestamp). Confirm against the hacker dashboard after sign-in.
- The fetch tool paraphrases and caps quotes at about 125 characters, so the text below is a **close paraphrase, not verbatim**, except where in quotation marks.
- The schedule page (/info/schedule) on the mirror was **not read**: the fetch was refused by this session's permission check.

## What changed vs the Nov 27 "details coming soon" state
| Sponsor | Amount (unchanged) | Nov 27 | Dec 1 (mirror) |
|---|---|---|---|
| Hedera | $15,000 | details coming soon | **Full text posted: 3 tracks** (see below) |
| Tachi | $1,750 | details coming soon | **Full text posted: 1 track** |
| Uniswap Foundation | $5,000 | coming soon | **Still "coming soon"** |
| ENS | $5,000 | coming soon | **Still "coming soon"** |
| New sponsors | none | none | **None seen.** Partner total is still $26,750, plus Finalist prizes |

---

## 1. Finalist prizes (all finalists)
- Per person, by team size: solo = 250 USDC, no travel; 2 people = 250 USDC + 250 USDC travel; 3 to 5 people = 1,000 USDC + 500 USDC travel.
- Travel reimbursement is for one in-person ETHGlobal hackathon within 365 days.
- Finalist pack (any team size): $828 off ETHGlobal Plus, a finalist hoodie, and $10,000 AWS credits (eg.to/how-to-aws).

## 2. Hedera: $15,000 total, 3 tracks
Source: https://ethglobal.vercel.app/events/agenticmarkets/prizes (Dec 1 2026)

### Track 1: Built on Hedera (Continuity Track only): $1,000
- Split evenly among all qualifying projects. **Continuity Track participants only**; not open to the from-scratch track.
- Project must come from an earlier hackathon or already exist on Hedera.
- Needs substantive new work during the event (new features, new Hedera services, major architecture change). Polish and bug fixes don't count.
- Public GitHub repo whose README separates old and new work (ideally commit history or a diff). Demo video of 5 minutes or less on the new work.
- Extra points: real users or deployment, newly integrated Hedera services, a post-hackathon roadmap.
- Continuity Track announcement: https://x.com/ETHGlobal/status/2056399209767866682 (not read; X is blocked).

### Track 2: Most Profitable Agent: $7,000 (1st $4,000, 2nd $2,000, 3rd $1,000)
- Judged on whether the agent's finances are sustainable: it earns from real counterparties, pays for its own inference, data and compute, and runs without manual top-ups.
- Example ideas: a service agent selling x402 data or inference; a subcontracting agent keeping a margin; a market-making agent living off spreads; an adaptive agent that reprices or shuts down as its balance changes.
- **Requirements:**
  - The agent has its own Hedera account that both earns and spends: at least one payment received for work and at least one of its own inputs paid for.
  - A revenue and cost ledger for the demo period, with transactions viewable on HashScan.
  - **Revenue must come from counterparties other than the builder.** Payments from the builder's own wallets do not count.
  - Public GitHub repo; README covers setup, architecture and the economic model. Demo video of 5 minutes or less.
- Extra points: mainnet with real revenue; earning from other teams' agents; ledger published on **HCS**; discoverable via **UCP** or a directory; on-chain identity via **ERC-8004 or HCS-14**.

### Track 3: Smartest DeFi Agent: $7,000 (1st $4,000, 2nd $2,000, 3rd $1,000)
- Judged on the agent's intelligence and usefulness, **not profit** (that is Track 2).
- Example ideas: a news-driven prediction-market trader, a liquidation guardian, a smart DCA bot, an order manager on **SaucerSwap**, a treasury agent proposing multisig moves.
- **Requirements:**
  - An AI agent that decides on and executes at least one DeFi action (trade, order, deposit, repayment or vote) on testnet or mainnet.
  - Public GitHub repo; README covers setup, architecture and decision logic. Demo video of 5 minutes or less.
- Extra points: reacting to live data (oracles, news, on-chain events); **guardrails such as spending limits or human approval**; a decision audit trail on **HCS**; multi-agent coordination; paying for data via **x402**; on-chain identity via **ERC-8004 or HCS-14**.

### Hedera resources listed
Hedera Discord, Scaffold HBAR templates, Hedera Skills, developer docs, **Hedera Agent Kit**, **Blocky402 facilitator**, code snippets, developer tooling, "Start building on Hedera". (Link URLs were not returned by the fetch.)

### Hedera hints (what they want)
- Named in the prize text: x402 (and Blocky402), HCS (ledger / audit trail), ERC-8004 and HCS-14 identity, UCP discovery, SaucerSwap, Agent Kit, spending limits / human approval.
- **Not mentioned** in the prize text: threshold keys, Agent Accounts, the hosted MCP, Asset Tokenization Studio.
- Compared with ETHOnline 2026 (Sep; https://genfinity.io/2026/08/27/hedera-15k-bounties-ethonline-2026-agentic-ai-payment-tokenization/), which had x402 payments, tokenization, Hedera Harness and Continuity tracks, this event drops tokenization and Harness and splits agents into "profitable" and "smart DeFi".

## 3. Uniswap Foundation: $5,000
- Prize text: **still "coming soon"** on Dec 1. No tracks, requirements or judging notes.
- Link on the page: https://www.uniswapfoundation.org/build
- Best guide until posted (unverified for this event): at ETHGlobal Tokyo (Sep 2026, https://ethglobal.com/events/tokyo2026/prizes/uniswap-foundation) the track was "Best Uniswap Stack Contribution" ($6K main, 3/2/1K; plus $4K Continuity). It covered the API, v2/v3/v4 AMMs, CCA, v4 hooks, improvements to official repos and tooling. Requirements: public open-source GitHub repo, a **FEEDBACK.md** file, a submission to the Uniswap Developer Feedback Form linking to it, and a README pointing to the relevant code lines.
- No Uniswap post about this event was found. Latest agent-related Uniswap items found: 7 AI Skills (Feb 2026), Trading Tools (Jul 2026), Aggregator Hooks live (Oct 22 2026). Uniswap X posts could not be read.

## 4. ENS: $5,000
- Prize text: **still "coming soon"** on Dec 1. No tracks, requirements or judging notes.
- The page blurb frames ENS as a way to give **AI agents names, reputation and discoverability**, and mentions subname ecosystems.
- Best guide until posted (unverified for this event): ETHGlobal Tokyo (Sep 2026) had "Best Use of ENSv2", $7K. ETHGlobal New York 2026 (https://ethglobal.vercel.app/events/newyork2026/prizes/ens) had "Best ENS Integration for AI Agents" ($4K: names, resolution, subname registries, text-record metadata, agent discovery), "Most Creative Use" ($4K), a pooled "Integrate ENS" ($6K), and Continuity ($6K). Those required a working demo with **no hard-coded values**.
- Relevant ENS material: ENSIP-25 (verifiable agent identity, links to ERC-8004; https://ens.domains/blog/post/ensip-25), ENSIP-26 agent text records (draft), the ENS blog post on ERC-8004 (https://ens.domains/blog/post/ens-ai-agent-erc8004), and ENSv2 on mainnet since Oct 27 2026. No ENS post naming this event was found.

## 5. Tachi: $1,750
### What Tachi is
- **TACHI, "Bitcoin's Agentic Execution Layer"** (https://tachibtc.com/). The prize page describes it as native, programmable BTC for agents, BTCfi, x402 payments and verifiable AI actions, **without bridges or sidechains**. This confirms it is tachibtc, **not** tachi.sh (an unrelated "professional network for AI agents" by MXFLO Inc., not yet launched).
- Tech (from tachibtc.com): runs within Bitcoin's consensus with no L1 changes and anchors state to Bitcoin mainnet. Taproot vaults (2-of-2 with unilateral exit), TAURUS signatures, the **SatVM** runtime (EVM is one of its runtimes, alongside Script, WASM, SVM and ABCI). Its FAQ mentions "402 payments with native satoshis". David Chaum is listed as scientific advisor.
- Developer docs: https://docs.tachibtc.com/evm. Per the Nov 27 research, the SDK is on GitHub Packages (needs a GitHub token with read:packages) and there is a Signet RPC at https://rpc-signet.tachibtc.com. No native BTC value inside contracts yet; ERC-20-style tokens work.

### Track: Best Agentic App on Bitcoin with Tachi: $1,750 (1st $1,000, 2nd $500, 3rd $250)
- Build EVM apps on Bitcoin with Tachi, where agents discover services, transact and act with verifiable safeguards.
- **Requirements:** deploy a smart contract using Tachi on **Bitcoin Signet**, and show a working end-to-end flow.
- Suggested directions:
  - **A2A payments (x402):** an agent pays another agent or API (e.g. for a BTC risk signal) using a test ERC-20. Stretch: spending limits, receipts, usage-based billing.
  - **Discover and hire agents (ERC-8004):** a marketplace to register, find, hire and rate agents. Stretch: ERC-8183-inspired escrow with an evaluator approving the work.
  - **Guarded agentic DeFi:** an agent proposes or executes a DeFi action within user limits. **Must show both an allowed action and a rejected one.** Stretch: verifiable evidence for model decisions (zkML optional).
- Resources: Tachi EVM docs and the Tachi Telegram channel.

## 6. Deadline and rules (from the mirror's /info/details, Dec 1 2026)
- **Submission deadline as written: "Sunday, December 6th 2026 at 12:00 pm EST."** (= Dec 6, 10:30 PM IST). Late submissions are not accepted.
- This still conflicts with the event data read on Nov 27 (hacking Dec 3 to Dec 10, 10:30 AM IST). **Nothing found on Dec 1 resolves the conflict.** Dec 6 is a Sunday in 2026, which fits the wording, but the details page has no event dates at all, so it may be template text. **Plan for Dec 6; confirm in the hacker dashboard.**
- Submission options: (1) Finalist + Partner prizes: you present live to judges; partners judge asynchronously. (2) Partner prizes only: you explain how you used each partner's tools, give feedback, and add comments per prize.
- Demo video: **2 to 4 minutes** (rejected outside this range), 720p or higher, not sped up, no phone recording, **no TTS or AI voiceover**, no music over descriptive text, intro of about 20 s at most, slides of 4 bullets at most. (Hedera's own tracks say 5 minutes or less; ETHGlobal's 2 to 4 minute rule is the stricter one.)
- Finalist judging: 7 minutes per team (4 demo, 3 Q&A). Criteria: Technicality, Originality, Practicality, Usability (UI/UX/DX), WOW factor. An async first round typically sends the top 20% to live judging; it does not affect partner prizes.
- **Up to 3 Partner Prizes per project.** Several tracks from one partner count as one partner.
- From-scratch rule: work must start after the official start; projects started earlier are ineligible for partner and finalist prizes. Continuity tracks may build on existing code if the old work is documented.
- Version control throughout (big single commits or missing history can disqualify). AI tools allowed if documented, and all spec files, prompts and planning artifacts must be included.

## 7. Workshop and kickoff schedule
- **Not read.** /info/schedule on ethglobal.com fails, and the same page on the mirror was refused by this session's permission check.
- ETHGlobal's Luma calendar (https://luma.com/ethglobal) shows no Agentic Markets kickoff or December 2026 events (only ETHConf 2027). No sponsor workshop topics were found in web search.
- Unverified expectation from past async events (e.g. the Open Agents kickoff on Luma, https://luma.com/aps612s1): a livestreamed kickoff on day 1 with sponsor intros. Check the hacker dashboard or ETHGlobal Discord after Dec 3 kickoff.

## Sources
- https://ethglobal.vercel.app/events/agenticmarkets/prizes (read Dec 1 2026; mirror, not verified as official)
- https://ethglobal.vercel.app/events/agenticmarkets/info/details (read Dec 1 2026)
- https://ethglobal.vercel.app/events/newyork2026/prizes/ens
- https://ethglobal.com/events/tokyo2026/prizes/uniswap-foundation
- https://tachibtc.com/ ; https://docs.tachibtc.com/evm ; https://tachi.sh/ (the unrelated Tachi)
- https://genfinity.io/2026/08/27/hedera-15k-bounties-ethonline-2026-agentic-ai-payment-tokenization/
- https://ens.domains/blog/post/ensip-25 ; https://ens.domains/blog/post/ens-ai-agent-erc8004
- https://luma.com/ethglobal
- Earlier notes in this folder: application.md, research_sponsors.md (Nov 27 2026)
