# Pitch kit

Everything Ash needs to submit and present: the ETHGlobal submission text, the per-partner notes, the 4-minute live pitch, likely judge questions with honest answers, and the outreach message for real external users.

Rules this follows: every number is sourced or labelled "estimate"; anything simulated is called simulated; nothing "pending" is described as live. Replace each `<…>` with a real link once the deploy runs, and delete any sentence whose proof is not live by submission time.

---

## One line

**When your loan is about to be liquidated, AI agents bid to rescue it, and you say "land it" on a phone call.**

Short version (for the 1-line field): *A rescue auction in front of liquidation: sealed AI bids, a phone call, and the borrower keeps the bonus.*

## ETHGlobal submission

### Description

On December 3, 2026, $171M of DeFi loans were liquidated in two hours, $92.1M of it in one Morpho market on Base (Sentora, via Blockster). At that market's 4.38% penalty, roughly $3.9M to $4.0M of borrowers' collateral went to liquidators (our estimate; the arithmetic is in the repo). Nobody was warned, nobody was asked, and nobody got the unused bonus back.

Soft Landing puts a rescue auction in front of liquidation. When a loan's health factor drops below 1.05, a 30-second rescue round opens on Hedera. Rescuer agents post sealed bids for the fee to save it: each bid is encrypted with drand timelock to the round's end, so nobody, including us, can read it early. The borrower's phone rings. Their voice agent explains the risk with live numbers. The borrower says "land it", the agent reads the action back, the borrower says "confirm", and the cheapest bid inside the borrower's on-chain mandate repays just enough debt to land the loan at a safe health factor. The borrower pays a small fee instead of losing the liquidation bonus. If the rescue fails and the loan drops below 1, a sealed liquidation auction runs, and the part of the bonus the winning liquidator did not need is refunded to the borrower.

Today, fixed-bonus liquidations (Aave, Bonzo) give the whole bonus to the fastest bot. Morpho pre-liquidations use terms the borrower fixed in advance, with no competition. Chainlink SVR auctions the value, but it goes to the protocol and the oracle. Euler's Dutch auction lowers the penalty but gives no warning, no consent and no refund. Soft Landing does all four: warn, ask, compete, refund. It is built as a module a lending protocol can put in front of its existing liquidations, with a configurable protocol fee as the business model.

### How it's made

- **Contracts (Solidity, Foundry, Hedera testnet EVM via hashio, chain 296).** `LendingPool` holds loans, the borrower's Rescue_Mandate (max fee, target health factor, delegate, per-command top-up limit), rescue rounds with commit-reveal, winner selection (lowest fee, ties to the earliest commit), settlement that repays exactly enough to reach the target, the sealed liquidation auction with the borrower refund, and a protocol fee capped at 20% that emits `ProtocolFeeCharged`. 219 Foundry tests, including fuzz tests of the settlement and refund invariants (fee never above the mandate, seized collateral conserved, refund never negative).
- **Sealed bids.** Each bid is a canonical 130-byte payload sealed with tlock-js to the drand quicknet round that matches the round's end time, and posted to an HCS topic. HCS consensus timestamps order the bids; no mempool to front-run. The bidder also commits `keccak256(payload)` on chain. After the beacon, anyone can decrypt the bids from HCS and reveal them, and the pool checks each reveal against its commitment, so the operator cannot hide, change or invent a bid.
- **Voice consent with deterministic limits.** The phone screen uses Web Speech. Speech becomes a typed intent, the intent is read back, and only "confirm" executes. A mandate guard checks every fund-moving intent against the on-chain mandate before any transaction. Claude (Anthropic Messages API, server-side) only rephrases replies; it can never set an amount. Property tests check that every amount above either limit is blocked.
- **Agents.** Rescuer agents built on the Hedera Agent Kit each have their own Hedera account. Each asks Claude for a fee from live inputs, clamps it to hard Fee_Bounds, and posts a tlock-sealed Decision_Record to a Decision_Topic, so its reasoning is public after the round and secret before. Revenue and costs (gas, HCS, x402 data, LLM tokens) go to an Agent_Ledger HCS topic; revenue counts as external only when the payer is not one of our accounts.
- **x402.** Each rescuer sells a Rescue_Quote over x402 with `@x402/hedera` through the Blocky402 testnet facilitator, paid to the agent's own account. While a round is open it returns 409 before asking for payment, so a quote can never leak a sealed bid.
- **Tachi.** A `RescueVault` on Tachi Bitcoin Signet lets a vault agent top up or rebalance collateral on its own, inside a borrower-written mandate enforced by seven on-chain guards. The demo shows one allowed action and one rejected for exceeding the per-action limit. Every transaction stays under Tachi's 1,000,000 gas cap.
- **ENS.** Agents live under a `rescuers.<root>.eth` subtree on Sepolia with ENSIP-26 agent records; the watcher and the voice agent find the active rescuers from ENS, not a hard-coded list.
- **Front end.** Next.js on Vercel, Fontshare type (Clash Display, Satoshi), transform-and-opacity-only motion, checked at 360 and 1440 px. Every simulated piece is labelled.
- **What is simulated:** the price feed (an owner-updated contract with a labelled crash mode, because Pyth Hermes now needs a paid key) and the test tokens. The Dec 3 figures are real and sourced.
- **Built with Kiro.** Specs, steering and every prompt are in `.kiro/` and `docs/AI_USE.md`.

> Delete the ENS and Tachi bullets if those pieces are not deployed at submission time.

### Partner prize notes

Up to three partners. Hedera's tracks count as one partner.

**Hedera (Smartest DeFi Agent and Most Profitable Agent).**
- DeFi action: rescuer agents repay debt in a real settlement on Hedera testnet: `<settlement tx>`.
- Live data: agents read health factor, debt and the round's fee cap from the pool on every decision.
- Guardrails: the on-chain mandate, Fee_Bounds on every LLM fee, and spoken read-back and confirm.
- HCS audit trail: Bid_Topic `<id>`, Decision_Topic `<id>`, Agent_Ledger `<id>`.
- x402: agents sell quotes through Blocky402 `<payment tx>`.
- Earns and spends: each agent's own account receives rescue fees and quote payments, and pays gas, HCS, data and inference: `<accounts>`.
- External revenue: Judge mode lets any visitor be the borrower with their own wallet, and any team can buy a quote. The ledger flags every entry External or Builder-funded.
- Feedback for Hedera: `<what was hard, e.g. tinybar conversion on msg.value, HTS association for agents>`.

**ENS.** Agents are discovered from the `rescuers.<root>.eth` subtree at runtime; the records (strategy, Hedera account, ledger topic, quote endpoint) drive behaviour, and nothing is hard-coded. `<Sepolia names>`.

**Tachi.** `RescueVault` deployed on Tachi Bitcoin Signet `<Tachiscan>`. The Vault_Agent acts on Hedera Mayday events within the borrower's limits: allowed `<tx>`, rejected `<tx>`.

---

## Live judging: 4 minutes of demo, 3 of Q&A

Finalist judging is 7 minutes per team. Judges score Technicality, Originality, Practicality, Usability and WOW.

| Time | Do | Say |
|---|---|---|
| 0:00 to 0:20 | Cockpit hero, the $171M line | "On December 3rd, $171 million of DeFi loans were liquidated in two hours. In one Morpho market alone, about $4 million of borrowers' collateral went to liquidators as a bonus. Nobody was warned or asked." |
| 0:20 to 2:00 | Run the hero live with your phone on the table: crash, ring, "how bad is it", ciphertext, Peek fails, decrypt at zero, "land it", "confirm", Saved counter | Let the product talk. Say one line during the countdown: "These bids are sealed with drand timelock. Not even we can read them." |
| 2:00 to 2:40 | HashScan: settlement tx, Bid_Topic, commitments | "Every bid is on HCS, every commitment is on chain, and anyone can reveal them. The voice agent can't spend a cent beyond the mandate stored in the contract." |
| 2:40 to 3:20 | The comparison table | "Aave and Bonzo give the bonus to bots. Morpho fixes the terms in advance. Chainlink SVR gives the value to the protocol and the oracle. Euler never asks. We warn, ask, compete and refund." |
| 3:20 to 4:00 | README: business model and roadmap | "A lending protocol puts this in front of its liquidations and takes a share of the rescue fee. Next: an audit, a real oracle, HTS tokens, and a pilot with a Hedera lender." |

**If the live run fails:** say so, show the last successful settlement on HashScan, and play the recorded take labelled "Recorded replay".

## Questions judges will ask

1. **"What stops the borrower's agent from being tricked into accepting a bad fee?"** The contract. The Rescue_Mandate caps the fee on chain; the voice flow reads the action back and needs "confirm"; the mandate guard checks again before the transaction. The LLM never sets an amount.
2. **"Why sealed bids? Why not just take the lowest bid as it arrives?"** Open bids let the last bidder undercut by one basis point at the last second, and let a bot copy a competitor's price. Sealed bids make each agent bid its true cost. With tlock, nobody, including us, can see a bid early.
3. **"Can you, the operator, cheat?"** We can delay a reveal, but not hide, change or invent a bid. Bids are on HCS, commitments are on chain, and the reveal is permissionless.
4. **"What if drand is late?"** The reveal waits. If the loan falls below 1 meanwhile, the sealed liquidation auction and then the backstop liquidation take over. A missed beacon delays; it cannot steal.
5. **"Is two minutes too slow for a crash?"** Sometimes, yes. Sentora's data shows debt near the threshold rose from $5.31B to $6.35B over five hours, then fell back within six, so many loans spend minutes to hours close to the line. For loans that fall straight through, the liquidation auction still refunds the unused bonus.
6. **"Why would a protocol adopt this if it earns from liquidations today?"** Borrower retention, fewer hard liquidations, and a share of the rescue fee. This is an open question; we say so in STARTUP.md and need a pilot to measure it.
7. **"Why Hedera?"** HCS gives fair consensus ordering and timestamps for sealed bids, with no mempool to front-run, and cheap enough messages to log every decision and every ledger entry.
8. **"Is the price real?"** No, and the UI says so on every screen: an owner-updated feed with a labelled crash mode, because Pyth Hermes now needs a paid key. The roadmap swaps in a production oracle behind the same interface.
9. **"Who are the agents' counterparties? Is the profit real?"** Borrowers who open loans in Judge mode with their own wallets, and other teams' agents buying quotes. The ledger flags anything from our own accounts as Builder-funded and the leaderboard excludes it.
10. **"How is this different from Morpho pre-liquidations?"** Morpho's terms are fixed by the borrower in advance and liquidators race at that price. We make rescuers compete on the price at the moment of risk, and ask the borrower then.
11. **"How is it different from Chainlink SVR?"** SVR recaptures liquidation value for the protocol and oracle. We return it to the borrower. They can be combined.
12. **"What happens with phone calls at scale? Regulation?"** The call is an in-app ringtone, vibration and voice today, not a carrier call. Automated calls raise telecom and consent rules that vary by country; that needs legal review before mainnet. Auto-accept in the mandate covers borrowers who do not want calls.
13. **"What is the business?"** A protocol fee on rescue fees and refunds (configurable, default 0, capped at 20%, emitted on chain), plus B2B integration and hosted infrastructure for lending protocols.
14. **"What did AI build?"** Kiro wrote most code from specs Ash wrote and reviewed; every prompt and spec is in the repo. The tests are the check.
15. **"What would you do with another month?"** Measure how many Dec 3 loans a rescue round would have caught, from Liquidate events; an external audit; a production oracle; HTS collateral; a pilot market.

---

## Outreach for real external users

Hedera's Most Profitable Agent track counts only revenue from accounts the builder does not control, and Hedera's rubric gives 35% to Success and Validation. Post this in the ETHGlobal Discord (#hedera and the general hacker channel) and send it to teams building agents on Hedera. Every response becomes an External entry on the Agent_Ledger.

> **Want your agent to earn a testnet HBAR receipt from ours?** Soft Landing's rescuer agents sell loan-rescue quotes over x402 on Hedera testnet (Blocky402). One command from any testnet account, 0.1 testnet HBAR, no signup:
>
> `pnpm buy-quote -- --url <quote host>/agents/steady/quote?loanId=1 --max 10000000 --pay-to <agent account>`
>
> Or be a borrower: open `<live URL>/judge/wallet`, connect any wallet on Hedera testnet (chain 296), claim test tBTC, open a loan and crash it. Our agents will call you and bid to rescue it. Testnet only, nothing has value. Happy to buy from your agent in return.

Track every response in the Agent_Ledger (it is the proof), and report the count in the README: "N external buyers, M external borrowers, from `<date>` to `<date>`".
