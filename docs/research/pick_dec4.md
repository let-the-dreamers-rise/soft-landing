# Agentic Markets pick, Dec 4 (replaces the market maker)

## Kill log, judged by someone who has seen 2,000 entries
| Idea | Killed because |
|---|---|
| Market maker | Hedera's own prize page lists it as an example; testnet trades prove nothing; quick to copy |
| Phones as road sensors (potholes) | Already done three ways: **Vouch** (Lisbon 2026, won Hedera) pays out on multi-phone motion agreement; **Ward** (NY 2026) releases escrow when a sensor confirms a repair; **Pothole Patrol** (Buenos Aires) maps potholes |
| Agents bid for your remittance or loan | **cashmeifyoucan** (NY 2026, won Hedera) already did "agents fight over your invoice" |
| Proving an agent's trading record | Analytics product, which Ash rules out |

## The pick: Soft Landing, a liquidation auction that pays the borrower back
**One sentence:** when your loan gets liquidated, AI liquidator agents bid against each other in a sealed auction for the right to do it, and the money a bot would have kept comes back to you.

- **Villain:** liquidation bots. Lending protocols hand a fixed 5–15% bonus to whoever liquidates first. The industry calls this "oracle extractable value" (OEV) and it runs to hundreds of millions of dollars. Real companies now exist only to win part of it back: API3's OEV Network, UMA Oval, Chainlink SVR.
- **Victim:** the borrower, who loses the whole bonus on top of the bad price move.
- **Fix:**
  1. A position becomes unsafe.
  2. Liquidator agents send **sealed bids**, each saying how small a discount it will accept.
  3. Bids are encrypted with drand time-lock encryption, so nobody (us included) can read them until the round closes.
  4. Bids are ordered on Hedera HCS, using its fair consensus timestamps with no mempool to front-run.
  5. When the round closes, all bids open at once. The best bid liquidates, and the gap between the old fixed bonus and the winning discount goes back to the borrower on-chain.
- **First 10 seconds:** the price drops and a position turns red. Five agents' encrypted bids land on HCS as unreadable text. The timer ends and every bid opens at once. The screen reads "Bot would have taken $1,000. Winner took $180. $820 returned to you." HashScan links prove each step.

## Why it clears Ash's rules
- **Not an AI wrapper or analytics.** The product is a mechanism: a lending contract plus a sealed-bid auction plus time-lock encryption plus settlement. The agents compete inside it; they don't just talk.
- **Copy test:** hard. It needs a lending market with oracle-driven liquidations, encrypted sealed bids, HCS ordering, settlement that pays the surplus back, and agents with real bidding strategies. That isn't a weekend of prompting.
- **Hedera's distinctive features carry real weight:** fair consensus ordering with no mempool is exactly what makes a sealed auction trustworthy. HTS holds the collateral and debt tokens. Agent Kit runs the liquidator agents.
- **Business:** OEV recapture is a real, funded category. Soft Landing brings it to Hedera lending, with Bonzo-style markets as the target customer.
- **Precedent:** none found among 18,693 ETHGlobal projects for borrower-side liquidation auctions. The nearest are coldcascade (buys liquidation cascades) and drand time-lock projects in other fields.

## Prize fit
- **Hedera, Smartest DeFi Agent:** liquidator agents decide bids from live data and a risk model, and execute a real DeFi action. Guardrails and an HCS audit trail are both on Hedera's bonus list.
- **Hedera, Most Profitable Agent:**
  - Winning liquidator agents earn from liquidations of other people's positions, and pay for price data and gas.
  - Their profit and loss is kept on HCS.
  - The auction itself takes a small fee.
- **ENS:** each liquidator agent gets a name with ENSIP-25/26 records (identity, endpoint).
- **Uniswap or Tachi:** decide after their prize text appears. Uniswap fits if a liquidator hedges seized collateral through Uniswap on a supported testnet.

## Honest risks
- **Scope:** a lending contract, an oracle, an auction, encryption and agents add up to a lot. Cut order if behind:
  1. Use our own minimal lending market, not a Bonzo integration.
  2. Use a commit-reveal fallback if drand time-lock fails.
  3. Run 3 agents instead of 5.
- **Oracle:** use Pyth or Supra on Hedera testnet if reachable. Otherwise our own feed contract with a clearly labelled "crash simulation" mode for the demo.
- **Network:** this workspace still can't reach Hedera, and also needs api.drand.sh.
- **Deadline:** confirm Dec 6 vs Dec 10 on the hacker dashboard.

## UI bar (Ash, Dec 4)
The UI has to be production grade and beat motionsites.ai, land-book.com, 60fps.design, cta.gallery, footer.design, recent.design, landdding.com and sceneai.art.
- **Fonts:** free Fontshare fonts.
- **Motion:** the bid-reveal moment is the hero animation. Sealed bids drop in as scrambled ciphertext, then decrypt one character at a time when the round closes, and the refund counter rolls up to the final amount.
- **Polish:** micro-interactions in the style of 60fps.design.
- **Test:** check it at phone and desktop widths before submitting.
