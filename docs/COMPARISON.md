# What today's liquidations fail to do

How five liquidation designs treat a borrower whose loan is near liquidation. Each cell answers one question from the borrower's side, and the numbers in brackets point to the sources below. Marks show the outcome for the borrower: ✅ the borrower gets it, 🟡 partly, ❌ the borrower does not.

The same table renders in the cockpit UI from one typed file, [`apps/web/src/components/comparison/data.ts`](../apps/web/src/components/comparison/data.ts). Change both together; a test checks that every link in that file also appears here and that the check dates match.

**Sources checked: Dec 5, 2026.** Protocol parameters change through governance, so recheck the linked pages before quoting a number. All text is paraphrased from the sources.

## The table

| Design | Who keeps the liquidation value? | Is the borrower warned? | Does the borrower consent? | Is unused bonus refunded? | Do liquidators compete on price? |
|---|---|---|---|---|---|
| **Fixed-bonus liquidation** (Aave V3; Bonzo, an Aave v2 fork on Hedera) | ❌ The liquidator. It repays debt and takes collateral at a fixed per-asset discount. On Aave V3 Ethereum Core, a protocol fee of usually 10% of that bonus (20% for USDC and DAI) goes to the Aave treasury. [1] [4] [6] | ❌ No. The protocol has no warning step: any account may liquidate once the health factor is below 1. Bonzo's docs point borrowers to third-party alert tools such as HAL. [1] [6] | ❌ No. Liquidation is permissionless; the borrower is not asked. [1] [6] | ❌ No. The whole bonus stays with the liquidator. Aave V3 lets a liquidator repay up to 50% of the debt (100% at health factor 0.95 or below, or on positions under $2,000) even when less would restore the loan. Bonzo allows up to 50%. [2] [3] [6] | ❌ Speed, not price. The bonus is fixed, so liquidators race to be first with high-priority transactions. Bonzo's docs describe the same bot race and note that Hedera's fair transaction ordering limits MEV. [2] [6] [5] |
| **Pre-liquidation** (Morpho) | ❌ The liquidator, at the incentive factor the borrower chose in advance. The borrower pays less only if they picked a lower incentive than the market default. [9] [10] | ❌ No warning step is documented. The protection is a smaller liquidation that starts earlier, at the borrower-set pre-liquidation LTV, before the market cliff. [9] | ✅ In advance. The borrower authorises a contract with fixed parameters once; each later pre-liquidation runs without asking. [10] [9] | ❌ No. The liquidator keeps the pre-set incentive. [9] | 🟡 Only if set up. No bidding: with fixed parameters, liquidators race at the borrower-set incentive, first come, first served. If the borrower sets a rising incentive (preLIF1 < preLIF2), it works like a quasi-Dutch auction. [9] [11] |
| **Oracle value recapture** (Chainlink SVR, used by Aave) | ❌ Liquidator, protocol and oracle. Searchers bid for the right to liquidate right after a price update. On Aave the winning bid is split 65% to the Aave DAO and 35% to Chainlink (on Ethereum, 10% of each winning bid first goes to the block builder), and the liquidator keeps the bonus minus its bid. [12] [13] | ❌ No. SVR changes who captures the liquidation, not when it happens. [12] | ❌ No. The protocol chooses the feed (on Base and Ink, SVR is on by default and protocols can opt out). [12] | ❌ No. Recaptured value goes to the protocol and to Chainlink, none to the borrower. [12] [13] | ✅ Yes, an auction: Flashbots MEV-Share on Ethereum, Atlas on Base, Arbitrum, BNB Chain and other chains. The highest payment wins. [12] |
| **Dutch-auction liquidation** (Euler; Aave V4 uses a similar health-based bonus) | ❌ The liquidator, at a discount that starts at zero and grows as health worsens, up to a per-vault cap. [14] | ❌ No warning step is documented. An optional cool-off time delays liquidation after the last successful status check; it does not notify the borrower. [14] | ❌ No. Any liquidator may act once the account is eligible. [14] | 🟡 No refund, but a smaller penalty: the discount starts at zero, so a loan liquidated just past the threshold loses less than under a fixed bonus. [14] | ✅ Yes, implicitly. The first liquidator to accept the current discount wins, so competition finds the lowest bonus the market will take. [14] |
| **Rescue auction** (Soft Landing, this project) | ✅ Borrower and the cheapest bidder. Above health factor 1, the winning rescuer earns its bid fee, capped by the borrower's mandate below the 10% maximum bonus. Below 1, the liquidator keeps its bid discount and the rest of the bonus goes to the borrower. [16] [17] | ✅ Phone call. When health factor drops below 1.05, a Mayday opens a 30-second rescue round and the borrower's voice agent calls them. [16] [17] | ✅ The borrower says "land it" within the consent window, or sets auto-accept in their on-chain mandate in advance. The voice agent can never exceed the mandate. [16] [17] | ✅ By design: in a liquidation auction, the maximum bonus minus the winning discount is paid back to the borrower. This path is specified (Requirement 15) and not yet in the contract. [16] | ✅ Sealed-bid auction. Rescuer agents post bids sealed with drand timelock encryption; nobody can read them before the round ends, and the lowest valid fee wins. [16] |

## What each does well

- **Fixed-bonus liquidation.** Simple and well tested. Aave Labs describes it as effective at protecting the protocol from bad debt, which is the job it was built for. [3] Status note: Bonzo Lend has been paused since a third-party oracle exploit on July 11, 2026, and its recovery portal opened on November 12, 2026. [5] [7] [8]
- **Morpho pre-liquidation.** Puts the borrower in charge of the terms: lower penalties, partial deleveraging and health-based incentives, with any oracle including SVR. Audited by Spearbit and ABDK, key properties formally verified with Certora, and falls back to the normal Morpho liquidation if no one acts. [10] [9]
- **Chainlink SVR.** Wins back value that used to leak to block builders. Aave's SVR markets processed about $877.6M of liquidations and recaptured $21.3M, $13.9M of it for the Aave DAO, with about 89% recapture on Base and Arbitrum against about 52% on Ethereum Core (TokenLogic, July 2026). It falls back to the standard feed if the private route fails. [13] [12]
- **Dutch-auction liquidation.** Stops overpaying liquidators for loans that are only slightly unhealthy. Aave V4, live on Ethereum since March 30, 2026, moved the same way: a bonus that rises as health falls, and repayment only up to a target health factor. [14] [3] [15] [13]
- **Soft Landing.** Gives the borrower a warning, a choice and the leftover value, with prices set by competition. A configurable protocol fee (off by default, capped at 20%) applies to rescue fees and refunds, never to principal. Limits: Hedera testnet only and unaudited, with a labelled simulated price feed. Rescue rounds and the protocol fee are in the contract; the liquidation auction and refund are specified but not yet built. It has not run at mainnet scale. [17] [16]

## How to read this fairly

- The designs are not mutually exclusive. Morpho pre-liquidations can read an SVR oracle [10], and Aave runs SVR on top of its own liquidation engine [13]. Soft Landing's rescue auction could sit in front of any of them, as a step before the protocol's normal liquidation.
- "No warning step" means the liquidation mechanism has none. Apps and third-party tools (for example HAL alerts, which Bonzo's docs mention [6], or [DeFi Saver automation](https://help.defisaver.com/features/automation/how-does-automation-work)) can alert or deleverage a borrower who set them up in advance. Those are opt-in services outside the protocol.
- "Not documented" would mean no source we found answers the question. No cell needed it in this version; where a source is silent on a warning step, the cell says so in words.
- Soft Landing's row describes its specified and contracted behaviour on Hedera testnet. See the README for which parts are deployed and their HashScan links.

## Sources

1. Aave docs: Aave V3 overview. https://aave.com/docs/aave-v3/overview
2. Aave Help: Health factor and liquidations. https://aave.com/help/borrowing/liquidations
3. Aave Labs, Aave governance forum: Overview of Aave V4's liquidation engine (Dec 2025). https://governance.aave.com/t/overview-of-aave-v4-s-liquidation-engine/23531
4. LlamaRisk, Aave governance forum: Liquidation Protocol Fee ARFC, Ethereum Core (Aug 2026). https://governance.aave.com/t/arfc-liquidation-protocol-fee-increase-for-wbtc-weth-and-wsteth-on-aave-v3-ethereum-core/25470
5. Bonzo docs: Bonzo Finance overview (Aave v2 on Hedera). https://docs.bonzo.finance/hub
6. Bonzo docs: Liquidations. https://docs.bonzo.finance/hub/get-started/liquidations
7. Bonzo blog: Bonzo Lend incident report (Jul 2026). https://bonzo.finance/blog/bonzo-lend-incident-report-oracle-provider-exploit
8. Bonzo blog: Recovery portal launch (Nov 2026). https://bonzo.finance/blog/bonzo-lend-recovery-portal-launch
9. Morpho on GitHub: pre-liquidation contracts README. https://github.com/morpho-org/pre-liquidation
10. Morpho blog: Introducing pre-liquidations. https://morpho.org/blog/introducing-pre-liquidations-enhanced-loan-management-on-morpho/
11. Morpho docs: Liquidation. https://docs.morpho.org/learn/concepts/liquidation/
12. Chainlink docs: Smart Value Recapture (SVR) feeds. https://docs.chain.link/data-feeds/svr-feeds
13. TokenLogic, Aave governance forum: SVR expansion ARFC (Jul 2026). https://governance.aave.com/t/arfc-svr-expansion-next-phase-of-multi-network-expansion/25332
14. Euler docs: Liquidations. https://docs.euler.finance/learn/liquidations/
15. Aave docs: Aave V4 liquidations. https://aave.com/docs/aave-v4/positions/liquidations
16. Soft Landing spec: Requirements 3, 4, 8, 9, 15 and 23. [`.kiro/specs/soft-landing/requirements.md`](../.kiro/specs/soft-landing/requirements.md)
17. Soft Landing: LendingPool contract. [`contracts/src/LendingPool.sol`](../contracts/src/LendingPool.sol)

Further reading, not cited in the table: the Aave DAO's original SVR revenue-share terms (65% Aave, 35% Chainlink, first set for six months) are in the [ARFC addendum of March 2025](https://governance.aave.com/t/arfc-addendum-aave-dao-chainlink-smart-value-recapture-svr/21358).
