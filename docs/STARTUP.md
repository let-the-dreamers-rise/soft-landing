# Soft Landing: startup draft

> **Draft, Dec 5, 2026.** The hackathon's startup or accelerator track rules are not confirmed here, because ETHGlobal blocks automated fetches. **TODO (Ash): paste the track rules from the dashboard**, then reorder and trim this document to match them.
>
> Every number below links to its source. Numbers marked **estimate** are our arithmetic on sourced inputs, with the inputs shown so anyone can recompute them.

## One line

Soft Landing is a rescue auction that a lending protocol puts in front of liquidation: when a loan nears the edge, AI rescuer agents post sealed bids for the fee to save it, the borrower approves on a phone call with their agent, and if the rescue fails a sealed liquidation auction returns the unused bonus to the borrower.

## The problem

### December 3, 2026

All figures from [Blockster, citing Sentora data and Sentora's Dec 4 incident report](https://blockster.com/sentora-defi-liquidations-171-million-cryptography-warning):

- Bitcoin fell more than 11%, and **$171M of DeFi lending positions were liquidated in two hours**. That was almost all of the $178.5M Sentora tracked over three days.
- Of the three-day total, $107.5M was on Morpho and $70.1M on Aave v3.
- **One Morpho market, cbBTC/USDC on Base, took $92.1M**, about 52% of the total. Sentora put its outstanding USDC loans at $1.63B in mid-November and says its borrowers were largely Coinbase retail customers managing their own collateral.
- Debt in positions with health factor below 1.1 (across Aave v3, Aave v4 and the Morpho markets Sentora monitors, those with more than $25M supplied on Dec 1) **rose from $5.31B to $6.35B in five hours, then fell back to $5.45B within six**. The $6.35B is debt near the threshold, not money lost.

Our reading, not Sentora's: the near-threshold pool shrank by about $0.9B while $171M was liquidated, so most of the debt that came close was not liquidated. Prices recovered, or borrowers repaid or added collateral. That window of minutes to hours, between "close" and "liquidated", is where a rescue can happen.

### What that cost borrowers (estimate)

Morpho's default liquidation pays the liquidator a Liquidation Incentive Factor set by the market's LLTV: LIF = min(1.15, 1 / (0.3 × LLTV + 0.7)), which is about 1.044 for an 86% LLTV market ([Morpho docs](https://docs.morpho.org/learn/concepts/liquidation/)). Coinbase's help page for its Morpho-backed USDC loans gives the same numbers: liquidation at 86% LLTV with a 4.38% penalty ([Coinbase Help](https://help.coinbase.com/en-gb/coinbase/trading-and-funding/loan/collateral)).

- LIF = 1 / (0.3 × 0.86 + 0.7) = 1 / 0.958 = 1.0438.
- If Sentora's $92.1M is debt repaid: 92.1 × 0.0438 ≈ **$4.0M** to liquidators.
- If it is collateral seized: 92.1 × (1 − 1 / 1.0438) ≈ **$3.9M** to liquidators.

So in one market, in one crash, roughly **$3.9M to $4.0M of borrowers' collateral went to liquidators as the incentive**, before gas and swap costs. Morpho takes no fee on default liquidations ([Morpho blog](https://morpho.org/blog/introducing-pre-liquidations-enhanced-loan-management-on-morpho/)), so all of it went to liquidators. This is an estimate: we have not yet confirmed which basis Sentora used, or whether some positions used pre-liquidation contracts with different terms. Recomputing it from the market's Liquidate events is a Crash_Replay task (Requirement 17).

### Why the design leaves money on the table

Today's mechanisms each fix part of the problem, and none gives the borrower all four of: a warning, a say, the unused bonus, and a price set by competition. The full sourced table is in [COMPARISON.md](COMPARISON.md). In short:

- **Fixed bonus (Aave V3, Bonzo).** The liquidator takes a fixed per-asset discount; Aave V3 also allows repaying up to 50% of the debt even when less would restore the loan, which Aave Labs itself calls over-liquidation ([Aave governance](https://governance.aave.com/t/overview-of-aave-v4-s-liquidation-engine/23531)).
- **Morpho pre-liquidation.** The borrower opts in to terms in advance. Liquidators race at that price, or at a health-based price if the borrower set one; nobody bids it down ([Morpho pre-liquidation README](https://github.com/morpho-org/pre-liquidation)).
- **Chainlink SVR.** A real auction, but the proceeds go 65% to the Aave DAO and 35% to Chainlink, not to the borrower ([Aave governance, Jul 2026](https://governance.aave.com/t/arfc-svr-expansion-next-phase-of-multi-network-expansion/25332)).
- **Dutch auctions (Euler, and Aave V4's health-based bonus).** A smaller penalty for loans just past the line, but no warning, no consent and no refund ([Euler docs](https://docs.euler.finance/learn/liquidations/)).

## Market size

- **DeFi lending:** outstanding borrows on DeFi lending apps were **$20.43B at the end of Q2 2026**, down 27.61% in the quarter and down from an all-time high of $47.13B in September 2025. Total crypto-collateralised lending was $56.16B ([Galaxy Research, Q2 2026](https://www.galaxy.com/insights/research/crypto-leverage-report-q2-2026-defi-lending-decline-futures-open-interest)).
- **Liquidation flow:** Aave Labs describes Aave liquidations as up to hundreds of millions of dollars a month ([Aave governance](https://governance.aave.com/t/overview-of-aave-v4-s-liquidation-engine/23531)). On one market, Aave V3 Ethereum Core, LlamaRisk measured **14,006 liquidations and about $1.05B of seized collateral between April 2025 and June 2026** ([LlamaRisk, Aave governance, Aug 2026](https://governance.aave.com/t/arfc-liquidation-protocol-fee-increase-for-wbtc-weth-and-wsteth-on-aave-v3-ethereum-core/25470)).
- **Value in the liquidation bonus:** on $867.8M of SVR-era liquidations on Aave V3 Ethereum Core, the bonus available to external liquidators (after Aave's protocol fee) was **$40.56M**, about 4.7% of volume (our division). Across Aave's SVR deployments, about $877.6M of liquidations produced $21.3M of recaptured revenue, $13.9M of it for the Aave DAO ([TokenLogic, Aave governance, Jul 2026](https://governance.aave.com/t/arfc-svr-expansion-next-phase-of-multi-network-expansion/25332)). That a protocol and an oracle network built an auction to capture this value shows it is large enough to compete for. Soft Landing routes it to the borrower first.
- **Hedera specifically:** small today. Bonzo, the main Aave-based lender on Hedera, reported about $22.5M TVL in December 2024 ([Bonzo blog](https://bonzo.finance/blog/bonzo-finance-it-s-time-to-borrow)) and has been paused since a third-party oracle exploit on July 11, 2026 ([Bonzo incident report](https://bonzo.finance/blog/bonzo-lend-incident-report-oracle-provider-exploit); [recovery portal, Nov 2026](https://bonzo.finance/blog/bonzo-lend-recovery-portal-launch)). Hedera is where we build and prove the product; the revenue market is EVM lending at large.

**TODO (Ash):** a bottom-up revenue estimate needs a sourced figure for annual liquidation volume across Aave, Morpho and their forks. The figures above cover single markets. We found only a third-party, unsourced claim of "over $2.1 billion liquidated in 2025", so it is not used here. A query over Liquidate events on the main markets would give a recomputable number.

## Who the customers are

| Who | What they get | Do they pay? |
|---|---|---|
| **Borrowers** | A phone call before liquidation, a spoken yes or no, a rescue fee below the liquidation bonus, and a refund of the unused bonus if a liquidation still happens. | Yes, indirectly: the rescue fee they accept funds the rescuer, and the protocol fee is a share of it. |
| **Lending protocols** (Bonzo when it reopens, Aave forks, Morpho app builders) | A borrower-friendly liquidation layer they can market, fewer hard liquidations, and loans that land back at a safe health factor. | Yes: the protocol fee is set and received per market, plus B2B integration (below). |
| **Rescuer and liquidator agents** (keepers, market makers, AI agents) | Fee income from rescues and auctions, with visible P and L. | No. They earn, and they are the supply side. |
| **Lenders** | A rescue repays debt while health factor is still at or above 1, before bad debt can form. | No. |

## Business model

1. **Protocol fee on rescue fees and refunds.** `LendingPool.sol` already implements it: `protocolFeeBps` is set by the owner through `setProtocolFee`, is 0 by default, and is capped by `MAX_PROTOCOL_FEE_BPS = 2000` (20%). Every charge emits `ProtocolFeeCharged(kind, amount, fee)`, so revenue is visible on HashScan. The fee is taken only from two amounts that today's liquidations hand to liquidators, the rescue fee and the borrower refund, and never from principal. Rounding favours the rescuer or borrower. Status: the rescue-fee charge is wired into rescue settlement today; the refund charge (`FeeKind.BorrowerRefund`) is defined and goes live with the sealed liquidation auction (task 11.1). See [`contracts/src/LendingPool.sol`](../contracts/src/LendingPool.sol).
2. **B2B integration.** A protocol adopts the rescue auction as a module in front of its existing liquidation: the contract reads one price feed and two ERC-20s and exposes the loan book through `getLoan`, `healthFactor` and events. We sell integration, hosted watcher and settler infrastructure with uptime targets, the white-label call experience, and support. A revenue share of the protocol fee with the integrating protocol is the default offer.

**Illustration, not a forecast.** Assume a market with a 4.4% liquidation incentive (the Morpho 86% LLTV case above) where $100M of debt would otherwise be liquidated, a 2% average winning rescue fee, and a 10% protocol fee:

- Borrowers pay $2.0M in rescue fees instead of about $4.4M in liquidation incentive, so they keep about $2.4M.
- Rescuers earn $2.0M gross, of which the protocol fee takes $0.2M.
- Soft Landing's revenue is $0.2M, before any revenue share.

Every input is an assumption to be replaced with measured data from the testnet agents and, later, a partner market.

## Competition and adjacent products

The design comparison is in [COMPARISON.md](COMPARISON.md). Products a borrower or protocol might pick instead:

- **Aave V4's liquidation engine** (live on Ethereum since March 30, 2026): a health-based bonus and repayment only up to a target health factor ([Aave governance](https://governance.aave.com/t/overview-of-aave-v4-s-liquidation-engine/23531)). It reduces the penalty inside one protocol; it does not warn, ask or refund.
- **Chainlink SVR**: recaptures value for the protocol and oracle. It is a complement: Soft Landing runs before liquidation, SVR during it.
- **Morpho pre-liquidations**: borrower opt-in, fixed terms. A possible integration path, since the borrower already authorises a contract in advance.
- **Position automation such as [DeFi Saver](https://help.defisaver.com/features/automation/how-does-automation-work)**: the borrower pre-configures a trigger and the automation deleverages their own position. It needs set-up before the crash and does not create a market among rescuers.
- **Early-stage projects**: for example ımyo, whose [site](https://imyo.com/) describes automated Morpho pre-liquidation protection, one-click refinancing and health-factor alerts on Base, with its first phase still behind an email sign-up. We list it to be complete and have not verified its claims.
- **Monitoring and alerts**: tools such as HAL, which Bonzo's docs suggest for health-factor notifications ([Bonzo docs](https://docs.bonzo.finance/hub/get-started/liquidations)). They warn, but the borrower still has to act alone, at the market price, in time.

Where Soft Landing is different: it combines the warning, the consent, the refund and the price competition in one mechanism, and the competition happens among independent agents with sealed bids, so no single keeper sets the price.

## Go-to-market

1. **Prove it on Hedera testnet (now).** A public cockpit, contracts verified on HashScan, every bid, reveal, settlement and agent P and L on HCS. Hedera's sponsor tracks are the first audience.
2. **First design partner on Hedera.** Offer Bonzo, or another Hedera lending market, a free pilot on one market with the protocol fee shared. Bonzo is rebuilding after the July 2026 incident, so the pitch is borrower protection and transparency, and the timing is theirs to choose.
3. **Aave forks on EVM chains.** The pool's integration surface (one oracle, two ERC-20s, a loan book read through views and events) maps onto Aave-style markets. Target forks that compete on borrower experience.
4. **Morpho app builders.** Front-ends that already offer pre-liquidation opt-ins to retail borrowers, the group hit hardest on Dec 3.
5. **Open the rescuer side.** Publish the agent kit and the x402 Rescue_Quote_API so third-party agents and keepers compete. More rescuers means lower fees for borrowers.

## Roadmap to mainnet

| Stage | What | Exit test |
|---|---|---|
| 1. Testnet P0 | Rescue rounds, settlement, sealed liquidation auction, voice consent, live cockpit (this hackathon) | End-to-end rescue on Hedera testnet with HashScan links, no mocks in the demo path |
| 2. Hardening | Fuzz and invariant suites on every settlement path; internal review; public bug bounty on testnet | Invariants hold under long fuzz runs; no open high-severity findings |
| 3. Audit | At least one external audit of `LendingPool` and the auction contracts; fixes re-reviewed | Published report, all high and medium findings resolved |
| 4. Real oracle | Replace the labelled `SimulatedFeed` with Pyth on Hedera (or another production feed) behind `IPriceFeed`, with staleness and deviation checks. The Bonzo incident shows that oracle verification is the real attack surface. | Feed adapter audited; price circuit breakers tested |
| 5. HTS tokens | Support native Hedera Token Service assets, including token association, instead of test ERC-20s | Rescue and auction pass with HTS collateral and debt |
| 6. Keeper decentralisation | Anyone can run the watcher and settler (reveal is already permissionless); several independent operators; project-run agents off the critical path; owner powers behind a timelock and multisig | Rounds open and settle with the project's own services switched off |
| 7. Guarded mainnet | One partner market, low caps, protocol fee on, monitoring public | 90 days without loss, with measured savings published |

## Risks and open questions

- **Smart contract risk.** The contracts are unaudited and testnet only.
- **Oracle risk.** Wrong prices break any lending market; Bonzo's July 2026 loss came from a third-party oracle, not its own contracts.
- **Speed in a fast crash.** A rescue round (30 s), the reveal window (60 s) and the consent window (30 s) take up to two minutes. If the health factor falls below 1 first, the sealed liquidation auction and then the backstop liquidation take over (Requirements 15 and 16). We need measured data on how often that happens.
- **Rescuer liquidity.** Rescuers need stablecoins at the worst moment. If nobody bids, the borrower falls back to a liquidation.
- **drand dependency.** Sealed bids rely on drand quicknet publishing on time. A missed beacon delays the reveal; the backstop path covers it, but the dependency must be documented for integrators.
- **Protocol incentives.** Protocols earn from liquidations today (Aave's liquidation protocol fee and SVR revenue). Soft Landing must show that borrower retention and the shared protocol fee outweigh lower liquidation income.
- **Incumbent response.** Large protocols can copy parts of the design, as Aave V4 did with over-liquidation.
- **Calling users.** Phone calls by an AI agent raise consent, telecom and privacy rules that vary by country. Legal review is needed before mainnet.
- **Hedera market size.** Hedera lending is small and its largest lender is paused, so growth depends on reaching EVM lending beyond Hedera.

## Founder story

> **TODO (Ash): founder story.** Who you are, why this problem, what you have built before, and why you will keep going after the hackathon. Do not let an agent write this section.

## Sources used here

- Blockster, citing Sentora: [$171M in DeFi loans liquidated in two hours](https://blockster.com/sentora-defi-liquidations-171-million-cryptography-warning)
- Morpho docs: [Liquidation](https://docs.morpho.org/learn/concepts/liquidation/); Morpho blog: [Introducing pre-liquidations](https://morpho.org/blog/introducing-pre-liquidations-enhanced-loan-management-on-morpho/); Morpho: [pre-liquidation README](https://github.com/morpho-org/pre-liquidation)
- Coinbase Help: [USDC loan collateral](https://help.coinbase.com/en-gb/coinbase/trading-and-funding/loan/collateral)
- Aave governance: [Overview of Aave V4's liquidation engine](https://governance.aave.com/t/overview-of-aave-v4-s-liquidation-engine/23531); [SVR expansion ARFC, Jul 2026](https://governance.aave.com/t/arfc-svr-expansion-next-phase-of-multi-network-expansion/25332)
- Euler docs: [Liquidations](https://docs.euler.finance/learn/liquidations/)
- Galaxy Research: [The State of Crypto Leverage, Q2 2026](https://www.galaxy.com/insights/research/crypto-leverage-report-q2-2026-defi-lending-decline-futures-open-interest)
- LlamaRisk, Aave governance: [Liquidation Protocol Fee ARFC, Aug 2026](https://governance.aave.com/t/arfc-liquidation-protocol-fee-increase-for-wbtc-weth-and-wsteth-on-aave-v3-ethereum-core/25470)
- Bonzo: [It's time to borrow](https://bonzo.finance/blog/bonzo-finance-it-s-time-to-borrow); [Bonzo Lend incident report](https://bonzo.finance/blog/bonzo-lend-incident-report-oracle-provider-exploit); [Recovery portal launch](https://bonzo.finance/blog/bonzo-lend-recovery-portal-launch)
- DeFi Saver: [How does Automation work?](https://help.defisaver.com/features/automation/how-does-automation-work)
- Soft Landing: [`contracts/src/LendingPool.sol`](../contracts/src/LendingPool.sol), [`.kiro/specs/soft-landing/requirements.md`](../.kiro/specs/soft-landing/requirements.md), [COMPARISON.md](COMPARISON.md)
