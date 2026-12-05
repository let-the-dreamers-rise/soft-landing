# Requirements Document

## Introduction

Soft Landing is a loan-rescue market on Hedera testnet. When a borrower's loan nears liquidation, a "Mayday" opens a short sealed-bid round in which AI rescuer agents bid the fee they will accept to repay part of the debt and lift the loan back to a safe health factor. Bids are time-lock encrypted (tlock-js, drand quicknet) to the round end and posted to a Hedera Consensus Service (HCS) topic, so nobody can read them early, including the borrower's own agent. The lowest valid fee inside the borrower's on-chain mandate wins, and the rescue settles once the borrower consents by voice or the mandate allows auto-accept. If the rescue fails and the loan falls below health factor 1, a sealed liquidation auction runs instead, and the unused part of the liquidation bonus is returned to the borrower.

The hero experience is a phone call. When Mayday opens, the borrower's phone rings with an incoming call from "your agent". The borrower talks to the agent, asks why the loan is in danger and what the bids are, and says "land it" to accept the rescue. The cockpit UI shows the loan as an altimeter, the bids arriving as ciphertext, the decryption at zero, and a "Saved: $X" counter with the on-chain transaction link.

Real-world motivation: on Dec 3, 2026, BTC fell more than 11% and about $171M of DeFi lending positions were liquidated in two hours, $92.1M of it in one Morpho cbBTC/USDC market on Base. Debt with health factor below 1.1 rose from $5.31B to $6.35B in five hours and fell back to $5.45B within six, which means many loans came close and there was a window to rescue them (Blockster, citing Sentora: https://blockster.com/sentora-defi-liquidations-171-million-cryptography-warning).

### Priorities

Each requirement carries a priority tag that reflects deadline risk:

- **[P0]** Rescue auction, sealed bids, phone-call voice agent, altimeter hero. Must ship.
- **[P1]** Liquidation fallback with borrower refund.
- **[P2]** Opening hook with real Dec 3 crash data.
- **[P3]** Agent profit-and-loss leaderboard, x402 data purchases, ENS agent names.

### Constraints carried from steering

- All writes happen on Hedera testnet (EVM chain id 296 via https://testnet.hashio.io/api) or Sepolia (ENS only). Mainnet data is read only. No real money is spent.
- Every simulated piece is labelled as simulated in the UI and the README. Sponsor technology is never faked.

## Glossary

- **Lending_Pool**: The Solidity contract on Hedera testnet EVM that holds collateral, issues Test_Stablecoin loans, stores Rescue_Mandates, records Bid_Commitments, and settles rescues and liquidations.
- **Borrower**: The account that deposits collateral and borrows from the Lending_Pool.
- **Loan**: One Borrower position in the Lending_Pool, consisting of collateral, debt, and a Rescue_Mandate.
- **Collateral_Asset**: HBAR or a test HTS token accepted as collateral.
- **Test_Stablecoin**: A test token with no real value that the Lending_Pool lends.
- **Price_Feed**: The component that supplies the Collateral_Asset price to the Lending_Pool. The Price_Feed is either the Pyth feed on Hedera testnet or the Simulated_Feed.
- **Simulated_Feed**: An owner-updated price feed used when Pyth is unreachable and for Judge_Mode markets.
- **Crash_Simulation_Mode**: A Simulated_Feed mode that lowers the price along a scripted path to trigger Mayday on demand.
- **Health_Factor**: (collateral value × liquidation threshold) ÷ debt value for a Loan, computed by the Lending_Pool from the Price_Feed.
- **Rescue_Threshold**: The Health_Factor below which a Loan qualifies for a Rescue_Round (default 1.05).
- **Rescue_Mandate**: On-chain limits the Borrower sets for a Loan: maximum rescue fee in basis points (Max_Rescue_Fee), target Health_Factor after rescue (Target_Health_Factor), whether auto-accept is allowed, the Health_Factor at which auto-accept may trigger (Auto_Accept_Health_Factor), the Agent_Delegate account, the per-command voice top-up limit, and a Top_Up_Reserve.
- **Top_Up_Reserve**: Collateral the Borrower pre-deposits into the Lending_Pool that the Agent_Delegate may move into the Loan's collateral within the Rescue_Mandate limits.
- **Agent_Delegate**: The Hedera account the Borrower authorises in the Rescue_Mandate to accept rescues and make top-ups on the Borrower's behalf, within the Rescue_Mandate limits.
- **Mayday**: The event in which a Loan's Health_Factor is below the Rescue_Threshold and at or above 1, and a Rescue_Round opens.
- **Rescue_Round**: A sealed-bid round of fixed duration (default 30 seconds) whose end time maps to a specific drand quicknet round.
- **Rescuer_Agent**: An autonomous agent built on Hedera Agent Kit V4, with its own Hedera account and strategy, that bids in Rescue_Rounds.
- **Liquidator_Agent**: An autonomous agent built on Hedera Agent Kit V4, with its own Hedera account and strategy, that bids in Liquidation_Auctions.
- **Rescue_Bid**: A Rescuer_Agent's offer, consisting of the round id, the bidder account, a fee in basis points, and a random salt.
- **Liquidation_Bid**: A Liquidator_Agent's offer, consisting of the round id, the bidder account, a discount in basis points, and a random salt.
- **Bid_Payload**: The canonical byte encoding of a Rescue_Bid or Liquidation_Bid.
- **Sealed_Bid**: A Bid_Payload encrypted with tlock-js to the drand quicknet round that matches the round end time.
- **Bid_Topic**: The HCS topic to which Sealed_Bids are posted. HCS consensus timestamps fix bid order.
- **Bid_Commitment**: A hash of a Bid_Payload recorded in the Lending_Pool before the round ends.
- **Reveal**: A transaction that submits a decrypted Bid_Payload to the Lending_Pool, which verifies the Bid_Payload against its Bid_Commitment.
- **Reveal_Window**: A fixed period after a round ends (default 60 seconds) during which any account may submit Reveals.
- **Settler**: The off-chain service that fetches the drand beacon after a round ends, decrypts Sealed_Bids from the Bid_Topic, and submits Reveals and settlement transactions. Any account may run a Settler.
- **Consent_Window**: The period after the Reveal_Window closes during which the Borrower may accept the winning Rescue_Bid (default 30 seconds).
- **Rescue_Settlement**: The Lending_Pool operation in which the winning Rescuer_Agent repays part of the debt and receives collateral equal in value to the repaid amount plus the winning fee.
- **Liquidation_Auction**: A sealed-bid round, using the same sealing, commitment, and Reveal rules as a Rescue_Round, that runs when a Loan's Health_Factor is below 1.
- **Max_Bonus**: The fixed maximum liquidation bonus in basis points defined by the Lending_Pool.
- **Borrower_Refund**: (Max_Bonus − winning discount) × seized collateral value, paid to the Borrower after a Liquidation_Auction settles.
- **Backstop_Liquidation**: A standard liquidation at Max_Bonus that any account may execute.
- **Savings**: For a Rescue_Settlement, the estimated loss under liquidation at Max_Bonus minus the rescue fee paid. For a Liquidation_Auction, the Borrower_Refund.
- **Watcher**: The off-chain service that monitors Loans and calls the Lending_Pool to open Rescue_Rounds and Liquidation_Auctions.
- **Voice_Agent**: The borrower-facing agent in the mobile web app that holds two-way conversations using browser speech recognition, a free-tier LLM, and browser speech synthesis.
- **Call_Screen**: The full-screen incoming-call interface the Voice_Agent shows when Mayday opens.
- **Intent**: A structured command derived from a Borrower utterance, with a type (ask_risk, ask_do_nothing, ask_bids, add_collateral, land_it, confirm, cancel, unknown) and typed parameters.
- **Intent_Parser**: The component that turns a Borrower utterance into an Intent.
- **Intent_Printer**: The component that turns an Intent into a canonical read-back sentence.
- **Fund_Moving_Intent**: An Intent of type add_collateral or land_it.
- **Mandate_Guard**: The component that checks a Fund_Moving_Intent against the on-chain Rescue_Mandate before any transaction is submitted.
- **Cockpit_UI**: The Next.js web app that shows Loans, rounds, and agents.
- **Altimeter**: The Cockpit_UI instrument whose altitude represents a Loan's Health_Factor.
- **Peek_Button**: A Cockpit_UI control that attempts to decrypt Sealed_Bids before the round ends.
- **Saved_Counter**: The Cockpit_UI element that rolls up to the Savings amount after settlement.
- **Judge_Mode**: A Cockpit_UI flow in which any visitor gets a test Loan on a Simulated_Feed market and can crash the price.
- **Crash_Replay**: The opening Cockpit_UI section that shows real Dec 3, 2026 liquidation data read from public mainnet chain logs.
- **Agent_Ledger**: The HCS topic on which each Rescuer_Agent and Liquidator_Agent logs revenue and costs.
- **Leaderboard**: The Cockpit_UI view that ranks agents by net profit computed from the Agent_Ledger.
- **HashScan_Link**: A link to the HashScan testnet explorer page for a transaction, account, or HCS message.
- **Repository**: The public source repository for Soft Landing, including the README and the .kiro specs.

## Requirements

### Requirement 1: Lending pool loans [P0]

**User Story:** As a Borrower, I want to deposit collateral and borrow Test_Stablecoin on Hedera testnet, so that I have a Loan that Soft Landing can protect.

#### Acceptance Criteria

1. WHEN a Borrower deposits Collateral_Asset and requests a borrow amount that keeps the Health_Factor at or above the Lending_Pool's minimum opening Health_Factor, THE Lending_Pool SHALL transfer the requested Test_Stablecoin to the Borrower and record the Loan.
2. IF a borrow request would set the Health_Factor below the minimum opening Health_Factor, THEN THE Lending_Pool SHALL revert the transaction with a descriptive error.
3. WHEN a Borrower repays debt, THE Lending_Pool SHALL reduce the Loan's debt by the repaid amount.
4. IF a collateral withdrawal would set the Health_Factor below the minimum opening Health_Factor, THEN THE Lending_Pool SHALL revert the withdrawal.
5. THE Lending_Pool SHALL compute the Health_Factor of every Loan from the current Price_Feed price.
6. THE Lending_Pool SHALL accept writes only on Hedera testnet EVM chain id 296.

### Requirement 2: Price feed and crash simulation [P0]

**User Story:** As a Borrower and as a judge, I want a real price where available and a clearly labelled simulated crash, so that I can see Soft Landing react to a price drop on demand.

#### Acceptance Criteria

1. WHERE Pyth is reachable on Hedera testnet, THE Price_Feed SHALL read the Collateral_Asset price from Pyth.
2. IF the Pyth price is older than 60 seconds when the Lending_Pool reads the price, THEN THE Lending_Pool SHALL revert operations that depend on the price.
3. WHERE Pyth is unreachable or the market is a Judge_Mode market, THE Price_Feed SHALL use the Simulated_Feed.
4. THE Simulated_Feed SHALL accept price updates only from the owner account.
5. WHILE a market uses the Simulated_Feed, THE Cockpit_UI SHALL display a visible "Simulated price" label next to every price and Health_Factor shown for that market.
6. WHEN Crash_Simulation_Mode is activated for a market, THE Simulated_Feed SHALL lower the price along the scripted crash path and THE Cockpit_UI SHALL display a "Crash simulation" label for the duration of the crash.

### Requirement 3: Rescue mandate [P0]

**User Story:** As a Borrower, I want to set on-chain limits for rescues when I open a Loan, so that no rescue, agent, or voice command can cost me more than I agreed to.

#### Acceptance Criteria

1. WHEN a Borrower opens a Loan, THE Lending_Pool SHALL store a Rescue_Mandate containing Max_Rescue_Fee, Target_Health_Factor, the auto-accept flag, Auto_Accept_Health_Factor, the Agent_Delegate, the per-command top-up limit, and the Top_Up_Reserve amount.
2. IF a Rescue_Mandate sets Target_Health_Factor at or below the Rescue_Threshold, THEN THE Lending_Pool SHALL reject the Rescue_Mandate.
3. IF a Rescue_Mandate sets Max_Rescue_Fee at or above Max_Bonus, THEN THE Lending_Pool SHALL reject the Rescue_Mandate.
4. WHEN the Borrower updates a Rescue_Mandate with a transaction signed by the Borrower account, THE Lending_Pool SHALL store the updated Rescue_Mandate.
5. IF an account other than the Borrower attempts to update a Rescue_Mandate, THEN THE Lending_Pool SHALL revert the transaction.
6. WHILE a Rescue_Round for a Loan is open, THE Lending_Pool SHALL keep the Loan's Max_Rescue_Fee and Target_Health_Factor fixed at the values that applied when the round opened.

### Requirement 4: Mayday and rescue round opening [P0]

**User Story:** As a Borrower, I want a rescue round to open automatically when my Loan nears liquidation, so that agents compete to save my Loan before liquidation is possible.

#### Acceptance Criteria

1. WHEN a Loan's Health_Factor is below the Rescue_Threshold and at or above 1, THE Lending_Pool SHALL allow any account to open a Rescue_Round for that Loan.
2. IF a request to open a Rescue_Round arrives while the Loan's Health_Factor is at or above the Rescue_Threshold or below 1, THEN THE Lending_Pool SHALL revert the request.
3. WHILE a Rescue_Round is open for a Loan, THE Lending_Pool SHALL reject requests to open another Rescue_Round for that Loan.
4. WHEN a Rescue_Round opens, THE Lending_Pool SHALL record the round id, the round end time, the matching drand quicknet round number, and the Rescue_Mandate limits in force.
5. WHEN a price update sets a Loan's Health_Factor below the Rescue_Threshold and at or above 1, THE Watcher SHALL submit the open-round transaction within 10 seconds.
6. WHEN a Rescue_Round opens, THE Watcher SHALL publish a Mayday message to the Bid_Topic containing the round id, the Loan id, the round end time, and the drand round number.

### Requirement 5: Rescuer agents [P0]

**User Story:** As a protocol designer, I want several independent AI rescuer agents with different strategies, so that rescues are priced by real competition.

#### Acceptance Criteria

1. THE Soft Landing system SHALL run at least three Rescuer_Agents, each built on Hedera Agent Kit V4 and each with a distinct Hedera testnet account.
2. THE Soft Landing system SHALL give each Rescuer_Agent a distinct, documented bidding strategy.
3. WHEN a Mayday message appears on the Bid_Topic, each Rescuer_Agent SHALL decide within the Rescue_Round duration whether to bid, and WHEN a Rescuer_Agent decides to bid, the Rescuer_Agent SHALL post one Sealed_Bid to the Bid_Topic and one Bid_Commitment to the Lending_Pool before the round end time.
4. WHEN a Rescuer_Agent decides to bid, the Rescuer_Agent SHALL approve the Lending_Pool to pull the Test_Stablecoin needed to repay the debt portion required to reach the Target_Health_Factor.
5. THE Cockpit_UI SHALL show each Rescuer_Agent's account as a HashScan_Link.

### Requirement 6: Sealed bid encoding and encryption [P0]

**User Story:** As a Borrower, I want bids sealed until the round ends, so that nobody, including my own agent, can front-run or game the auction.

#### Acceptance Criteria

1. THE Bid_Payload encoder SHALL encode a Rescue_Bid or Liquidation_Bid into a canonical Bid_Payload.
2. THE Bid_Payload decoder SHALL decode a Bid_Payload into a Rescue_Bid or Liquidation_Bid.
3. FOR ALL valid Rescue_Bids and Liquidation_Bids, encoding then decoding SHALL produce a bid equal to the original (round-trip property).
4. IF the Bid_Payload decoder receives bytes that are not a valid Bid_Payload, THEN THE Bid_Payload decoder SHALL return a descriptive error.
5. WHEN a Rescuer_Agent or Liquidator_Agent seals a bid, the agent SHALL encrypt the Bid_Payload with tlock-js to the drand quicknet round recorded for the round end time.
6. FOR ALL valid Bid_Payloads, encrypting to a drand round and then decrypting with that round's published beacon SHALL produce the original Bid_Payload (round-trip property).
7. IF decryption is attempted before the target drand round is published, THEN the decryption SHALL fail with a "drand round not yet published" error.
8. IF a Sealed_Bid's HCS consensus timestamp is later than the round end time, THEN THE Settler SHALL treat the Sealed_Bid as invalid.

### Requirement 7: Bid commitments and permissionless reveal [P0]

**User Story:** As a Borrower, I want the contract to know how many bids were committed and to let anyone reveal them, so that a dishonest settler cannot hide the best bid.

#### Acceptance Criteria

1. WHILE a round is open, THE Lending_Pool SHALL accept a Bid_Commitment from any account and record the commitment, the bidder account, and the block timestamp.
2. IF a Bid_Commitment arrives after the round end time, THEN THE Lending_Pool SHALL revert the transaction.
3. WHILE the Reveal_Window is open, THE Lending_Pool SHALL accept a Reveal from any account.
4. WHEN a Reveal's Bid_Payload hash matches a recorded Bid_Commitment for the same round and bidder, THE Lending_Pool SHALL mark that bid as revealed with the decoded fee or discount.
5. IF a Reveal's Bid_Payload hash matches no recorded Bid_Commitment for the round, THEN THE Lending_Pool SHALL revert the Reveal.
6. FOR ALL Bid_Payloads, committing the hash and then revealing the same Bid_Payload SHALL be accepted, and revealing any Bid_Payload with a changed field SHALL be rejected (commit-reveal property).
7. WHEN a round ends, THE Settler SHALL fetch the drand beacon, decrypt every Sealed_Bid on the Bid_Topic for that round, and submit a Reveal for each decrypted bid within the Reveal_Window.
8. IF a committed bid has no Reveal when the Reveal_Window closes, THEN THE Lending_Pool SHALL exclude that bid from winner selection and record the bid as unrevealed.
9. THE Repository SHALL document the trust assumptions of the commit-reveal scheme, including that the Lending_Pool does not verify tlock decryption and that any party can reveal from public Bid_Topic data.

### Requirement 8: Winner selection and rescue settlement with consent [P0]

**User Story:** As a Borrower, I want the cheapest valid rescue to win and to settle only with my consent or my pre-set auto-accept, so that I stay in control and never pay more than my mandate.

#### Acceptance Criteria

1. WHEN the Reveal_Window closes, THE Lending_Pool SHALL select as winner the revealed Rescue_Bid with the lowest fee that is at or below the Max_Rescue_Fee.
2. IF two revealed Rescue_Bids have the same lowest fee, THEN THE Lending_Pool SHALL select the bid whose Bid_Commitment was recorded first.
3. WHEN the Agent_Delegate or the Borrower accepts the winning Rescue_Bid within the Consent_Window, THE Lending_Pool SHALL execute the Rescue_Settlement.
4. WHERE the Rescue_Mandate allows auto-accept, WHEN the Consent_Window ends without a Borrower response and the Loan's Health_Factor is at or below the Auto_Accept_Health_Factor, THE Lending_Pool SHALL allow any account to execute the Rescue_Settlement.
5. WHEN a Rescue_Settlement executes, THE Lending_Pool SHALL pull from the winning Rescuer_Agent the repay amount that brings the Loan to the Target_Health_Factor and transfer to the Rescuer_Agent collateral equal in value to the repay amount × (1 + winning fee).
6. FOR ALL Rescue_Settlements, the fee charged SHALL be at or below the Max_Rescue_Fee in force when the round opened (invariant).
7. FOR ALL Rescue_Settlements, the Loan's Health_Factor after settlement SHALL be at or above the Target_Health_Factor (invariant).
8. FOR ALL Rescue_Settlements, the collateral removed from the Loan SHALL equal the collateral received by the Rescuer_Agent (conservation invariant).
9. IF the winning Rescuer_Agent's repayment transfer fails, THEN THE Lending_Pool SHALL offer the next-lowest valid revealed Rescue_Bid under the same consent rules.
10. IF the Rescue_Settlement would leave the Health_Factor below the Target_Health_Factor at execution time, THEN THE Lending_Pool SHALL revert the settlement.
11. IF the Consent_Window ends with no settlement and auto-accept does not apply, THEN THE Lending_Pool SHALL close the Rescue_Round with no settlement.
12. WHEN a Rescue_Settlement executes, THE Lending_Pool SHALL emit an event containing the round id, the winning Rescuer_Agent, the fee, the repay amount, and the collateral transferred.

### Requirement 9: Incoming call on Mayday [P0]

**User Story:** As a Borrower, I want my phone to ring like an incoming call when my Loan is in danger, so that I notice in time to act.

#### Acceptance Criteria

1. WHEN a Rescue_Round opens for a Loan and the Borrower has the Cockpit_UI open on a phone, THE Voice_Agent SHALL display the Call_Screen within 3 seconds of the Mayday message reaching the Bid_Topic.
2. WHERE the Borrower has enabled call alerts with a prior tap in the Cockpit_UI, WHEN the Call_Screen appears, THE Voice_Agent SHALL play a ringtone and trigger device vibration on browsers that support the Vibration API.
3. THE Call_Screen SHALL show the caller as "your agent", the Loan's Health_Factor, and the seconds remaining in the Rescue_Round.
4. WHEN the Borrower taps accept on the Call_Screen, THE Voice_Agent SHALL speak an opening summary that states the current Health_Factor and the seconds remaining in the Rescue_Round.
5. WHEN the Borrower taps decline on the Call_Screen, THE Voice_Agent SHALL dismiss the Call_Screen and THE Cockpit_UI SHALL keep the Rescue_Round visible with a control to resume the call.

### Requirement 10: Voice conversation [P0]

**User Story:** As a Borrower, I want to talk to my agent and get answers based on live data, so that I understand my situation before I decide.

#### Acceptance Criteria

1. WHILE a call is active, THE Voice_Agent SHALL capture Borrower speech with browser speech recognition and reply with browser speech synthesis.
2. WHEN the Borrower asks why the Loan is in danger, THE Voice_Agent SHALL state the live Collateral_Asset price, the current Health_Factor, and the percentage price drop that would set the Health_Factor to 1.
3. WHEN the Borrower asks what happens if the Borrower does nothing, THE Voice_Agent SHALL state the estimated loss under liquidation at Max_Bonus and the estimated Borrower_Refund under the Liquidation_Auction fallback, each labelled as an estimate.
4. WHILE a Rescue_Round is open, WHEN the Borrower asks what the bids are, THE Voice_Agent SHALL state the number of Sealed_Bids received, state that nobody including the Voice_Agent can read the bids until the round ends, and state the seconds remaining.
5. WHEN the round's bids are revealed, THE Voice_Agent SHALL state the winning fee, the winning Rescuer_Agent, and the estimated Savings, and ask the Borrower to say "land it" to accept.
6. THE Voice_Agent SHALL answer the questions in criteria 2 to 4 from on-chain and Bid_Topic data read at the time of the question.
7. IF the LLM request fails or takes longer than 4 seconds, THEN THE Voice_Agent SHALL answer the questions in criteria 2 to 4 with a deterministic template reply built from the same live data.
8. WHERE browser speech recognition is unavailable, THE Call_Screen SHALL show a text input and a text transcript that offer the same Intents as voice.

### Requirement 11: Voice command parsing and fund-moving safety [P0]

**User Story:** As a Borrower, I want spoken commands to be safe, so that a misheard word can never move my money and nothing goes beyond my on-chain mandate.

#### Acceptance Criteria

1. WHEN the Voice_Agent receives an utterance, THE Intent_Parser SHALL produce one Intent with a type and typed parameters.
2. THE Intent_Printer SHALL produce a canonical read-back sentence for every Intent.
3. FOR ALL valid Intents, printing with the Intent_Printer then parsing with the Intent_Parser SHALL produce an Intent equal to the original (round-trip property).
4. IF the Intent_Parser cannot determine a single Intent type, or a Fund_Moving_Intent has a missing or non-numeric amount, THEN THE Intent_Parser SHALL return an Intent of type unknown and THE Voice_Agent SHALL ask the Borrower to repeat the command.
5. WHEN the Intent_Parser produces a Fund_Moving_Intent, THE Voice_Agent SHALL speak the Intent_Printer read-back and execute the Fund_Moving_Intent only after the Borrower's next utterance parses as an Intent of type confirm.
6. IF the Borrower's reply to a read-back parses as any Intent type other than confirm, THEN THE Voice_Agent SHALL cancel the pending Fund_Moving_Intent.
7. WHEN a Fund_Moving_Intent is confirmed, THE Mandate_Guard SHALL check the Intent against the on-chain Rescue_Mandate before the Agent_Delegate submits any transaction.
8. IF an add_collateral Intent exceeds the per-command top-up limit or the remaining Top_Up_Reserve, THEN THE Mandate_Guard SHALL block the Intent and THE Voice_Agent SHALL state that the amount requires a wallet signature and present a wallet signing request.
9. IF the Agent_Delegate submits a transaction that exceeds the Rescue_Mandate, THEN THE Lending_Pool SHALL revert the transaction.
10. THE Intent_Parser output SHALL be the only input that determines Fund_Moving_Intent type and amount, and LLM output SHALL be limited to conversational replies.
11. WHEN a Fund_Moving_Intent transaction is confirmed on-chain, THE Voice_Agent SHALL speak a confirmation of the action and amount and THE Call_Screen SHALL show the transaction's HashScan_Link.
12. IF a Fund_Moving_Intent transaction fails, THEN THE Voice_Agent SHALL speak the failure reason and THE Call_Screen SHALL show the failure.

### Requirement 12: Cockpit altimeter and sealed-bid reveal [P0]

**User Story:** As a Borrower and as a judge, I want to watch the loan fall, the sealed bids arrive, and the reveal at zero, so that I can see the sealing is real and how much I saved.

#### Acceptance Criteria

1. THE Altimeter SHALL display a Loan's Health_Factor as altitude, with marked bands for the Rescue_Threshold and for Health_Factor 1.
2. WHEN the Price_Feed price changes, THE Altimeter SHALL show the new Health_Factor within 2 seconds.
3. WHEN a Sealed_Bid reaches the Bid_Topic, THE Cockpit_UI SHALL display the Sealed_Bid's ciphertext prefix and a HashScan_Link to the HCS message within 3 seconds.
4. WHILE a round is open, THE Cockpit_UI SHALL display a countdown of the seconds remaining until the round end time.
5. WHILE the round's drand round is not yet published, WHEN a user presses the Peek_Button, THE Cockpit_UI SHALL attempt tlock decryption in the browser and display "Too early: drand round not yet published".
6. WHEN the round's drand beacon is published, THE Cockpit_UI SHALL decrypt all Sealed_Bids for the round in the browser and display the decrypted fees together within 5 seconds.
7. IF a Sealed_Bid fails to decrypt or does not match a Bid_Commitment, THEN THE Cockpit_UI SHALL display that bid as invalid with the reason.
8. WHEN a Rescue_Settlement or Liquidation_Auction settlement is confirmed on-chain, THE Saved_Counter SHALL roll up from 0 to the Savings amount and display the settlement transaction's HashScan_Link.
9. WHERE Savings is a counterfactual estimate, THE Saved_Counter SHALL display an "estimate" label.

### Requirement 13: Judge mode [P0]

**User Story:** As a hackathon judge, I want to get a test loan and crash it myself, so that I can see the full rescue flow without setting anything up.

#### Acceptance Criteria

1. WHEN a visitor starts Judge_Mode, THE Cockpit_UI SHALL create a test Loan on a Simulated_Feed market funded from the project's testnet account and assign the visitor a session Agent_Delegate.
2. THE Cockpit_UI SHALL label the Judge_Mode crash control "Crash my loan (simulation)".
3. WHEN a visitor presses "Crash my loan (simulation)", THE Simulated_Feed SHALL enter Crash_Simulation_Mode for the visitor's market and the full Mayday, Rescue_Round, and settlement flow SHALL run on Hedera testnet.
4. IF a visitor requests more than 3 Judge_Mode loans in 24 hours, or the project's daily testnet HBAR budget is used up, THEN THE Cockpit_UI SHALL decline the request and offer a recorded run labelled "Recorded replay".

### Requirement 14: UI quality [P0]

**User Story:** As a judge, I want a polished, fast interface on phone and desktop, so that the product feels production grade.

#### Acceptance Criteria

1. THE Cockpit_UI SHALL use Fontshare fonts for all text.
2. THE Cockpit_UI SHALL render every screen at 360 px and 1440 px viewport widths without horizontal scrolling or overlapping elements.
3. WHILE the Altimeter, bid arrival, decryption, and Saved_Counter animations run, THE Cockpit_UI SHALL sustain at least 55 frames per second on desktop Chrome and at least 45 frames per second on a mid-range Android phone in Chrome.
4. THE Cockpit_UI SHALL deploy on the Vercel free tier.

### Requirement 15: Liquidation fallback with borrower refund [P1]

**User Story:** As a Borrower, I want a sealed liquidation auction if the rescue fails, so that liquidators compete and the unused bonus comes back to me.

#### Acceptance Criteria

1. WHEN a Loan's Health_Factor is below 1 and no Rescue_Settlement is pending, THE Lending_Pool SHALL allow any account to open a Liquidation_Auction for that Loan.
2. THE Soft Landing system SHALL run at least two Liquidator_Agents, each built on Hedera Agent Kit V4, each with a distinct Hedera testnet account and strategy.
3. THE Liquidation_Auction SHALL apply the sealing, Bid_Commitment, Reveal, and Reveal_Window rules of Requirements 6 and 7 to Liquidation_Bids.
4. WHEN the Liquidation_Auction's Reveal_Window closes, THE Lending_Pool SHALL select the revealed Liquidation_Bid with the lowest discount at or below Max_Bonus, breaking ties by earliest Bid_Commitment.
5. WHEN a Liquidation_Auction settles, THE Lending_Pool SHALL transfer the Borrower_Refund to the Borrower in the same transaction.
6. FOR ALL Liquidation_Auction settlements, the Borrower_Refund SHALL equal (Max_Bonus − winning discount) × seized collateral value and SHALL be at or above 0 (invariant).
7. FOR ALL Liquidation_Auction settlements, the seized collateral SHALL equal the collateral received by the Liquidator_Agent plus the collateral value paid as Borrower_Refund (conservation invariant).
8. WHEN a Liquidation_Auction settles, THE Voice_Agent SHALL state the Borrower_Refund amount and THE Saved_Counter SHALL display the Borrower_Refund.

### Requirement 16: Backstop liquidation [P1]

**User Story:** As a protocol designer, I want a standard liquidation when no auction bid wins, so that the Lending_Pool does not carry unliquidated bad loans.

#### Acceptance Criteria

1. IF a Liquidation_Auction's Reveal_Window closes with no valid revealed Liquidation_Bid, THEN THE Lending_Pool SHALL allow any account to execute a Backstop_Liquidation at Max_Bonus.
2. WHEN a Backstop_Liquidation executes, THE Lending_Pool SHALL emit an event marking the liquidation as a backstop with a Borrower_Refund of 0.

### Requirement 17: Dec 3 crash replay [P2]

**User Story:** As a judge, I want to see the real Dec 3 crash at the start, so that I understand the problem is real and large.

#### Acceptance Criteria

1. THE Crash_Replay SHALL display the count and total value of liquidations between the documented start and end blocks of the Dec 3, 2026 crash, derived from public Morpho liquidation events on Base and Aave liquidation events on mainnet chains.
2. THE Crash_Replay SHALL display, for each displayed figure, the source: the contract address and block range for chain-derived figures, and the Blockster/Sentora article link for the $171M, $92.1M, and health-factor-below-1.1 figures.
3. WHERE a dollar value is computed with a price that is not the exact price at the liquidation block, THE Crash_Replay SHALL label the value as an estimate.
4. THE Crash_Replay SHALL link at least five individual liquidation transactions to the matching block explorer.
5. THE Crash_Replay SHALL access mainnet chains with read-only calls.

### Requirement 18: Agent profit-and-loss ledger and leaderboard [P3]

**User Story:** As a judge for the Most Profitable Agent track, I want every agent's revenue and costs on a public ledger, so that profitability is verifiable.

#### Acceptance Criteria

1. WHEN a Rescuer_Agent or Liquidator_Agent completes a settlement, bid, or data purchase, the agent SHALL post a message to the Agent_Ledger containing the agent account, the action type, the revenue, the costs (gas, data fees, repaid capital), and a reference to the related transaction.
2. THE Leaderboard SHALL rank agents by net profit computed only from Agent_Ledger messages.
3. THE Leaderboard SHALL link each ranked agent's Agent_Ledger entries as HashScan_Links.

### Requirement 19: x402 data purchases [P3]

**User Story:** As an agent operator, I want agents to pay for market data per request, so that agent strategies show real agent-to-service payments.

#### Acceptance Criteria

1. WHERE a Rescuer_Agent or Liquidator_Agent strategy uses paid data, the agent SHALL buy the data with @x402/hedera through the Blocky402 testnet facilitator.
2. WHEN an x402 payment completes, the agent SHALL record the payment amount and transaction reference in the Agent_Ledger.

### Requirement 20: ENS agent names [P3]

**User Story:** As a judge, I want each agent to have a readable, verifiable ENS name, so that agents have a public identity.

#### Acceptance Criteria

1. THE Soft Landing system SHALL register an ENS name on Sepolia for each Rescuer_Agent and Liquidator_Agent.
2. THE Soft Landing system SHALL set the ENSIP-26 agent-context text record on each agent's ENS name, describing the agent's strategy and linking the agent's Hedera account and Agent_Ledger.
3. WHERE an agent is registered in an on-chain agent registry, THE Soft Landing system SHALL set the ENSIP-25 agent-registration text record on the agent's ENS name.
4. THE Cockpit_UI SHALL display each agent's ENS name wherever the agent appears, resolved from Sepolia.

### Requirement 21: Labelling and testnet safety [P0]

**User Story:** As a judge, I want every simulation and estimate clearly labelled and every write on testnet, so that I can trust what I am shown.

#### Acceptance Criteria

1. THE Cockpit_UI SHALL label every simulated component (Simulated_Feed prices, Crash_Simulation_Mode, recorded replays) as simulated wherever the component appears.
2. IF a connected wallet is on a network other than Hedera testnet chain id 296, THEN THE Cockpit_UI SHALL block write actions and prompt the user to switch to Hedera testnet.
3. THE Cockpit_UI SHALL display a persistent "Testnet: no real funds" indicator.

### Requirement 22: Documentation [P0]

**User Story:** As a judge, I want a clear README with sources and trust assumptions, so that I can check every claim.

#### Acceptance Criteria

1. THE Repository README SHALL give a source link for every number the README or the Cockpit_UI presents as real-world data.
2. THE Repository README SHALL list every simulated component and every trust assumption, including the commit-reveal trust model from Requirement 7.
3. THE Repository README SHALL credit prior art: Morpho pre-liquidations, Chainlink SVR, and Euler Dutch-auction liquidations.
4. THE Repository SHALL contain the .kiro specs and an AI-use log of the prompts used during the build.
5. THE Repository README SHALL link a demo video of 2 to 4 minutes at normal speed, narrated in Ash's own voice, in which the in-app Voice_Agent voice appears only as a product feature.
