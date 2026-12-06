# Requirements Document

## Introduction

Soft Landing is a loan-rescue market on Hedera testnet. When a borrower's loan nears liquidation, a "Mayday" opens a short sealed-bid round in which AI rescuer agents bid the fee they will accept to repay part of the debt and lift the loan back to a safe health factor. Bids are time-lock encrypted (tlock-js, drand quicknet) to the round end and posted to a Hedera Consensus Service (HCS) topic, so nobody can read them early, including the borrower's own agent. The lowest valid fee inside the borrower's on-chain mandate wins, and the rescue settles once the borrower consents by voice or the mandate allows auto-accept. If the rescue fails and the loan falls below health factor 1, a sealed liquidation auction runs instead, and the unused part of the liquidation bonus is returned to the borrower.

The hero experience is a phone call. When Mayday opens, the borrower's phone rings with an incoming call from "your agent". The borrower talks to the agent, asks why the loan is in danger and what the bids are, and says "land it" to accept the rescue. The cockpit UI shows the loan as an altimeter, the bids arriving as ciphertext, the decryption at zero, and a "Saved: $X" counter with the on-chain transaction link.

Real-world motivation: on Dec 3, 2026, BTC fell more than 11% and about $171M of DeFi lending positions were liquidated in two hours, $92.1M of it in one Morpho cbBTC/USDC market on Base. Debt with health factor below 1.1 rose from $5.31B to $6.35B in five hours and fell back to $5.45B within six, which means many loans came close and there was a window to rescue them (Blockster, citing Sentora: https://blockster.com/sentora-defi-liquidations-171-million-cryptography-warning).

### Priorities

Each requirement carries a priority tag that reflects deadline risk:

- **[P0]** Rescue auction, sealed bids, phone-call voice agent, altimeter hero, labelling, docs, startup readiness. Must ship.
- **[P1]** Sponsor-track qualifiers. Must ship before submission: liquidation fallback with borrower refund (Req 15, 16), agent profit-and-loss ledger (Req 18), x402 data purchases (Req 19), ENS agent fleet (Req 20), external counterparties (Req 24), agent identity and decision audit (Req 25), Tachi guarded rescue vault (Req 26).
- **[P2]** Opening hook with real Dec 3 crash data (Req 17).

### Sponsor tracks

Soft Landing enters three sponsors, the maximum the event rules allow: Hedera (Smartest DeFi Agent, Most Profitable Agent), ENS (Best Integration of AI Agents with ENSv2), and Tachi (Best Agentic App on Bitcoin). Requirement 22 maps each prize requirement to code, contracts, and transaction links.

### Constraints carried from steering

- All writes happen on Hedera testnet (EVM chain id 296 via https://testnet.hashio.io/api), Sepolia (ENS only), or Tachi Bitcoin Signet (RescueVault only). Mainnet data is read only. No real money is spent.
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
- **Voice_Agent**: The borrower-facing agent in the mobile web app that holds two-way conversations using browser speech recognition, Claude (Anthropic Messages API), and browser speech synthesis.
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
- **Judge_Mode**: A Cockpit_UI flow in which any visitor gets a test Loan on a Simulated_Feed market, either funded by a Project_Account or opened from the visitor's own wallet, and can crash the price.
- **Crash_Replay**: The opening Cockpit_UI section that shows real Dec 3, 2026 liquidation data read from public mainnet chain logs.
- **Agent_Ledger**: The HCS topic on which each Rescuer_Agent and Liquidator_Agent logs revenue and costs.
- **Leaderboard**: The Cockpit_UI view that ranks agents by net profit computed from the Agent_Ledger.
- **Project_Account**: Any Hedera, Sepolia, or Tachi account controlled by the Soft Landing team, including the operator, the Judge_Mode funding account, the Watcher, the Settler, the Fleet_Manager, and every agent account. Each Project_Account is listed in the Repository.
- **External_Revenue**: Agent revenue whose payer is not a Project_Account. A rescue fee counts as External_Revenue only when the Loan's Borrower is not a Project_Account.
- **Builder_Funded_Revenue**: Agent revenue whose payer is a Project_Account.
- **Test_Token_Faucet**: A public testnet contract from which any account may claim a capped amount of Collateral_Asset test tokens with no real value.
- **Rescue_Quote**: An indicative fee in basis points and repay amount that a Rescuer_Agent offers for a Loan with no open Rescue_Round, with a validity period. A Rescue_Quote is not a Rescue_Bid.
- **Rescue_Quote_API**: The HTTP endpoint through which each Rescuer_Agent sells Rescue_Quotes behind x402 payments.
- **Agent_Identity**: An agent's on-chain identity on Hedera testnet, either an HCS-14 identifier or an entry in an ERC-8004 identity registry contract.
- **Decision_Topic**: The HCS topic to which Rescuer_Agents post Decision_Records and the Fleet_Manager posts prune and spawn events.
- **Decision_Record**: A Rescuer_Agent's record of one Rescue_Round decision: the round id, the inputs used, the chosen fee or a no-bid decision, the decision source (LLM or deterministic fallback), whether a fee bound clamped the LLM output, and a rationale of at most 280 characters.
- **Fee_Bounds**: The documented minimum and maximum fee in basis points that a Rescuer_Agent's strategy allows.
- **ENS_Root**: The Sepolia ENS name owned by the project, written <root>.eth.
- **Agent_Fleet_Subtree**: The ENS names under ENS_Root that identify agents: rescuers.<root>.eth with one subname per Rescuer_Agent (<name>.rescuers.<root>.eth), and liquidators.<root>.eth with one subname per Liquidator_Agent.
- **Fleet_Manager**: The off-chain service that spawns agents into and prunes agents from the Agent_Fleet_Subtree.
- **Pruning_Window**: The period over which the Fleet_Manager measures an agent's net profit: the agent's 10 most recent Rescue_Rounds with a Decision_Record, configurable by the owner.
- **Tachi_Signet**: The Tachi Bitcoin Signet EVM chain, chain id 0x54434849 (1413695561), Cancun rules, at most 1,000,000 gas per transaction, gas paid in signet sats, explorer signet.tachibtcscan.com.
- **Vault_Collateral**: A test token on Tachi_Signet with no real value that stands in for BTC collateral.
- **RescueVault**: The Solidity contract on Tachi_Signet that holds a Borrower's Vault_Collateral and executes agent actions only within the Borrower's Vault_Mandate.
- **Vault_Mandate**: On-chain limits a Borrower sets in the RescueVault: the Vault_Agent account, the allowed action types (top_up, rebalance), the per-action amount limit, the cumulative amount limit per 24 hours, and the allowed destination accounts.
- **Vault_Agent**: The off-chain agent that proposes and submits top_up and rebalance actions to the RescueVault.
- **Tachiscan_Link**: A link to the signet.tachibtcscan.com page for a Tachi_Signet transaction, account, or contract.
- **HashScan_Link**: A link to the HashScan testnet explorer page for a transaction, account, or HCS message.
- **Repository**: The public source repository for Soft Landing, including the README and the .kiro specs.
- **Phone_Agent**: The Voice_Agent on a real phone call. It runs in the Phone_Call_Service, uses the same Intent_Parser, Intent_Printer, conversation state machine, reply templates and Mandate_Guard as the Call_Screen, and signs only as the Loan's Agent_Delegate.
- **Phone_Call_Service**: The Node process in `services/` (`pnpm phone`) that serves TwiML webhooks and the ConversationRelay WebSocket, places outbound calls through Twilio Programmable Voice, and logs every call to the Call_Topic.
- **ConversationRelay**: Twilio's `<Connect><ConversationRelay>` TwiML noun. Twilio runs speech-to-text and text-to-speech on the call and exchanges JSON text messages with the Phone_Call_Service over a WebSocket.
- **Call_Topic**: The HCS topic to which the Phone_Call_Service posts Call_Events.
- **Call_Event**: One HCS message about a phone call: call placed, ringing, answered, an utterance heard, a reply spoken, an action taken or refused with its transaction id, a recording made, or the call ended.
- **Phone_Brain**: The pluggable language model the Phone_Agent uses for phrasing and for answering open questions: Claude when ANTHROPIC_API_KEY is set, otherwise Gemini when GEMINI_API_KEY is set, otherwise deterministic templates.
- **Verified_Number**: The Borrower's own phone number, verified in the Twilio trial account. A Twilio trial account can only call Verified_Numbers.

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

### Requirement 18: Agent profit-and-loss ledger and leaderboard [P1]

**User Story:** As a judge for the Most Profitable Agent track, I want every agent's revenue and costs on a public ledger, so that profitability is verifiable.

#### Acceptance Criteria

1. WHEN a Rescuer_Agent or Liquidator_Agent completes a settlement, bid, or data purchase, the agent SHALL post a message to the Agent_Ledger containing the agent account, the action type, the revenue, the costs (gas, data fees, repaid capital), and a reference to the related transaction.
2. THE Leaderboard SHALL rank agents by net profit computed only from Agent_Ledger messages.
3. THE Leaderboard SHALL link each ranked agent's Agent_Ledger entries as HashScan_Links.
4. THE Soft Landing system SHALL give each Rescuer_Agent its own Hedera testnet account that receives the Rescuer_Agent's revenue and pays the Rescuer_Agent's costs.
5. WHEN a Rescuer_Agent uses an LLM inference or a paid data request, the Rescuer_Agent SHALL pay for the inference or data request from the Rescuer_Agent's own Hedera account and post the payment to the Agent_Ledger.
6. WHEN an agent posts revenue to the Agent_Ledger, the agent SHALL include the payer account and a flag that marks the revenue as External_Revenue or Builder_Funded_Revenue.
7. THE Leaderboard SHALL count only External_Revenue in the revenue used for ranking and SHALL display Builder_Funded_Revenue separately with a "Builder-funded" label.
8. FOR ALL sets of Agent_Ledger messages, the Leaderboard net profit of an agent SHALL equal the sum of the agent's External_Revenue minus the sum of the agent's costs (model-based property).
9. THE Repository README SHALL document the agents' economic model: revenue sources, cost sources, pricing, how External_Revenue is identified, the Agent_Ledger topic id, and the list of Project_Accounts.

### Requirement 19: x402 data purchases [P1]

**User Story:** As an agent operator, I want agents to pay for market data per request, so that agent strategies show real agent-to-service payments.

#### Acceptance Criteria

1. WHERE a Rescuer_Agent or Liquidator_Agent strategy uses paid data, the agent SHALL buy the data with @x402/hedera through the Blocky402 testnet facilitator.
2. WHEN an x402 payment completes, the agent SHALL record the payment amount and transaction reference in the Agent_Ledger.

### Requirement 20: ENS agent fleet on ENSv2 [P1]

**User Story:** As a judge for the ENS track, I want the agent fleet to live as an ENS subtree that the system discovers and evolves, so that ENS carries agent identity and discovery rather than decoration.

#### Acceptance Criteria

1. THE Soft Landing system SHALL register on Sepolia the Agent_Fleet_Subtree under ENS_Root, with one resolving subname for each active Rescuer_Agent under rescuers.<root>.eth and one for each active Liquidator_Agent under liquidators.<root>.eth.
2. THE Soft Landing system SHALL set the ENSIP-26 agent-context text record on each agent's ENS name, describing the agent's strategy and linking the agent's Hedera account, the Agent_Ledger, the Decision_Topic, and the agent's Rescue_Quote_API endpoint.
3. THE Soft Landing system SHALL set the ENSIP-25 agent-registration text record on each agent's ENS name, pointing to the agent's Agent_Identity entry on Hedera testnet.
4. THE Soft Landing system SHALL set the ENSIP-31 payment-preference records on each agent's ENS name, stating the asset and the chain on which the agent accepts payment.
5. THE Cockpit_UI SHALL display each agent's ENS name wherever the agent appears, resolved from Sepolia.
6. WHEN the Watcher or the Voice_Agent needs the set of active Rescuer_Agents, THE Watcher or THE Voice_Agent SHALL obtain the set by resolving the Agent_Fleet_Subtree on Sepolia, and the agent accounts and endpoints SHALL come from ENS records rather than configuration constants.
7. IF Sepolia resolution of the Agent_Fleet_Subtree fails, THEN THE Watcher and THE Voice_Agent SHALL use the last successfully resolved set and THE Cockpit_UI SHALL label the set "Cached ENS data" with the resolution time.
8. WHEN a Rescuer_Agent's net profit over the Pruning_Window is below zero, THE Fleet_Manager SHALL remove the Rescuer_Agent's subname from the Agent_Fleet_Subtree and register a replacement Rescuer_Agent with a new subname and a changed strategy.
9. WHEN the Fleet_Manager prunes or spawns an agent, THE Fleet_Manager SHALL post the event, the agent's net profit over the Pruning_Window, and the Sepolia transaction reference to the Decision_Topic.
10. FOR ALL sets of Agent_Ledger messages, the Fleet_Manager SHALL select for pruning exactly the Rescuer_Agents whose net profit over the Pruning_Window is below zero (model-based property).
11. THE Repository README SHALL link the live Cockpit_UI production URL and list the Sepolia ENS names of the Agent_Fleet_Subtree.

### Requirement 21: Labelling and testnet safety [P0]

**User Story:** As a judge, I want every simulation and estimate clearly labelled and every write on testnet, so that I can trust what I am shown.

#### Acceptance Criteria

1. THE Cockpit_UI SHALL label every simulated component (Simulated_Feed prices, Crash_Simulation_Mode, recorded replays) as simulated wherever the component appears.
2. IF a connected wallet is on a network other than Hedera testnet chain id 296 when the user starts a Lending_Pool write action, THEN THE Cockpit_UI SHALL block the write action and prompt the user to switch to Hedera testnet.
3. THE Cockpit_UI SHALL display a persistent "Testnet: no real funds" indicator.

### Requirement 22: Documentation [P0]

**User Story:** As a judge, I want a clear README with sources and trust assumptions, so that I can check every claim.

#### Acceptance Criteria

1. THE Repository README SHALL give a source link for every number the README or the Cockpit_UI presents as real-world data.
2. THE Repository README SHALL list every simulated component and every trust assumption, including the commit-reveal trust model from Requirement 7.
3. THE Repository README SHALL credit prior art: Morpho pre-liquidations, Chainlink SVR, and Euler Dutch-auction liquidations.
4. THE Repository SHALL contain the .kiro specs and an AI-use log of the prompts used during the build.
5. THE Repository README SHALL link a demo video of 2 to 4 minutes at normal speed, narrated in Ash's own voice, in which the in-app Voice_Agent voice appears only as a product feature.
6. THE Repository SHALL link only demo videos of at most 4 minutes at normal speed, including any sponsor-track video, so that every video meets both the 2 to 4 minute event rule and the 5 minute sponsor limit.
7. THE Repository README SHALL contain a "Sponsor tracks" section that maps each prize requirement of Hedera Smartest DeFi Agent, Hedera Most Profitable Agent, ENS Best Integration of AI Agents with ENSv2, and Tachi Best Agentic App on Bitcoin to the code paths, the deployed contract addresses and topic ids, and the HashScan_Links, Sepolia links, or Tachiscan_Links that show the requirement met.

### Requirement 23: Startup readiness and comparison with current systems [P0]

**User Story:** As a judge and as an investor, I want to see what today's liquidation systems fail to do and how Soft Landing could become a business, so that I can judge it as a startup.

#### Acceptance Criteria

1. THE Repository SHALL contain docs/STARTUP.md describing the problem with sourced numbers, the customers, the business model, the competition, the go-to-market plan, and the roadmap to mainnet.
2. THE Lending_Pool SHALL support a configurable protocol fee on rescue fees and Borrower_Refunds, set by the owner and capped, and SHALL emit an event whenever the fee is charged.
3. THE Repository README SHALL include a comparison table of fixed-bonus liquidation (Aave, Bonzo), Morpho pre-liquidations, Chainlink SVR, Euler Dutch-auction liquidations, and Soft Landing, covering who keeps the liquidation value, whether the borrower is warned, whether the borrower consents, and whether unused bonus is refunded, with a source for every row.
4. THE Cockpit_UI SHALL show the same comparison in a section titled "What today's liquidations fail to do".

### Requirement 24: External counterparties [P1]

**User Story:** As a judge for the Most Profitable Agent track, I want agents to earn from accounts the builder does not control, so that agent revenue is real market revenue.

#### Acceptance Criteria

1. WHERE a visitor chooses "Use my own wallet" in Judge_Mode, THE Cockpit_UI SHALL let the visitor open a Loan on a Simulated_Feed market from the visitor's own Hedera testnet account, with that account recorded as the Borrower.
2. WHERE a visitor chooses "Use my own wallet" in Judge_Mode, THE Cockpit_UI SHALL show a link to the Hedera Portal faucet for testnet HBAR and a control to claim Collateral_Asset test tokens from the Test_Token_Faucet.
3. IF an account requests more than the Test_Token_Faucet's per-account claim limit within 24 hours, THEN THE Test_Token_Faucet SHALL revert the claim with a descriptive error.
4. WHEN a Rescue_Settlement executes for a Loan whose Borrower is not a Project_Account, the winning Rescuer_Agent SHALL post the rescue fee to the Agent_Ledger as External_Revenue with the Borrower account as payer.
5. THE Soft Landing system SHALL run a Rescue_Quote_API for each Rescuer_Agent that sells Rescue_Quotes through @x402/hedera with the Blocky402 testnet facilitator, with payment settled to the Rescuer_Agent's own Hedera account.
6. WHEN a Rescue_Quote_API request carries no valid x402 payment, THE Rescue_Quote_API SHALL respond with HTTP status 402 and the x402 payment requirements, and SHALL return no Rescue_Quote.
7. WHEN a Rescue_Quote_API request carries an x402 payment that the Blocky402 facilitator verifies and settles, THE Rescue_Quote_API SHALL return the Rescue_Quote within 5 seconds.
8. IF a Rescue_Quote_API request names a Loan with an open Rescue_Round, THEN THE Rescue_Quote_API SHALL decline the request with HTTP status 409 before requesting payment, so that no quote can leak a Sealed_Bid.
9. WHEN a Rescue_Quote payment settles, the Rescuer_Agent SHALL post the payer account, the amount, the transaction reference, and the External_Revenue or Builder_Funded_Revenue flag to the Agent_Ledger.
10. THE Repository README SHALL document how another agent calls the Rescue_Quote_API, with the endpoint, the price, and a working example client.

### Requirement 25: Agent identity and decision audit [P1]

**User Story:** As a judge for the Smartest DeFi Agent track, I want each agent to have an on-chain identity and a public, tamper-evident record of why it bid, so that I can verify how the agents decide.

#### Acceptance Criteria

1. THE Soft Landing system SHALL give each Rescuer_Agent and Liquidator_Agent an Agent_Identity on Hedera testnet that records the agent's Hedera account, the agent's ENS name, and the agent's Rescue_Quote_API endpoint where the agent has one.
2. THE Cockpit_UI SHALL link each agent's Agent_Identity as a HashScan_Link wherever the agent appears.
3. WHEN a Rescuer_Agent decides to bid or not to bid in a Rescue_Round, the Rescuer_Agent SHALL post one Decision_Record to the Decision_Topic with an HCS consensus timestamp before the round end time.
4. WHILE a Rescue_Round's drand round is not yet published, the content of every Decision_Record for that round SHALL be unreadable to every party, including the Voice_Agent and the Settler.
5. IF the LLM proposes a fee outside the Rescuer_Agent's Fee_Bounds, THEN the Rescuer_Agent SHALL use the nearest Fee_Bounds value and mark the Decision_Record as clamped.
6. IF the Rescuer_Agent's LLM request fails or takes longer than 4 seconds, THEN the Rescuer_Agent SHALL decide with its deterministic fallback strategy and mark the Decision_Record's decision source as deterministic fallback.
7. FOR ALL LLM outputs, including malformed outputs, the fee in the resulting Decision_Record and Rescue_Bid SHALL lie within the Rescuer_Agent's Fee_Bounds (invariant).
8. FOR ALL valid Decision_Records, encoding then decoding SHALL produce a Decision_Record equal to the original (round-trip property).
9. WHEN the round's drand beacon is published, THE Cockpit_UI SHALL display each Decision_Record for the round with the inputs, the chosen fee or no-bid decision, the decision source, the rationale, and a HashScan_Link to the HCS message.
10. THE Repository README SHALL explain how the agents make decisions: the inputs, the LLM prompt, the Fee_Bounds guardrail, the deterministic fallback, and the Decision_Topic id.

### Requirement 26: Tachi guarded rescue vault [P1]

**User Story:** As a judge for the Tachi track, I want an agent to manage Bitcoin-side collateral only within limits a contract enforces, so that I can see guarded agentic DeFi on Bitcoin with one allowed and one rejected action.

#### Acceptance Criteria

1. THE RescueVault SHALL be deployed on Tachi_Signet and SHALL hold each Borrower's Vault_Collateral under a Vault_Mandate.
2. THE RescueVault SHALL use at most 1,000,000 gas for every transaction, including deployment, under Cancun rules.
3. WHEN the Borrower sets or updates a Vault_Mandate with a transaction signed by the Borrower account, THE RescueVault SHALL store the Vault_Mandate.
4. IF an account other than the Borrower attempts to set or update the Borrower's Vault_Mandate, THEN THE RescueVault SHALL revert the transaction.
5. WHEN the Vault_Agent observes a Mayday for the Borrower's Loan on Hedera testnet or a Collateral_Asset price drop of at least 5 percent within one hour, the Vault_Agent SHALL propose a top_up or rebalance action with an amount and a reason, and post the proposal to the Decision_Topic.
6. WHEN the Vault_Agent submits a top_up or rebalance action that is within the Vault_Mandate, THE RescueVault SHALL execute the action and emit an event containing the action type, the amount, the destination, and the cumulative amount moved in the current 24-hour period.
7. IF an action exceeds the per-action limit or the cumulative 24-hour limit, uses a disallowed action type or destination, or comes from an account other than the Vault_Agent, THEN THE RescueVault SHALL reject the action with an error naming the violated limit and leave all vault balances unchanged.
8. FOR ALL sequences of RescueVault actions, the cumulative amount moved in any 24-hour period SHALL be at or below the cumulative limit, and the sum of vault balances and amounts transferred out SHALL equal the sum deposited (invariant).
9. THE Vault_Agent SHALL deploy the RescueVault and submit every RescueVault transaction through @tachibtc/tachi-sdk-ts, with gas paid in signet sats.
10. THE Cockpit_UI SHALL show the RescueVault's Vault_Mandate and the latest allowed and rejected actions with Tachiscan_Links, label the token "Test tBTC on Tachi Signet", and submit RescueVault writes only on Tachi_Signet.
11. THE Repository README SHALL list the RescueVault address and at least one allowed and one rejected RescueVault transaction as Tachiscan_Links.
12. THE Repository README SHALL contain a Tachi section stating what the Vault_Agent does autonomously, where Tachi_Signet is used, and what is mocked or off-chain, including that the link between the RescueVault and the Hedera Lending_Pool is made off-chain by the Vault_Agent.
13. THE Repository SHALL contain docs/SECURITY.md covering key custody, spending controls, trusted services, and known limitations.

### Requirement 27: Real phone call with a two-way voice conversation [P0]

**User Story:** As a Borrower, I want my agent to ring my real phone when my loan is about to be liquidated and talk it through with me, so that I can save the loan by voice from anywhere, with the same safety limits as the Call_Screen.

#### Acceptance Criteria

1. WHEN a Mayday for a Loan whose Agent_Delegate is the Phone_Agent appears on the Bid_Topic, or WHEN Judge_Mode crashes such a Loan, THE Phone_Call_Service SHALL place one outbound call through Twilio Programmable Voice to the Borrower's Verified_Number within 5 seconds.
2. THE Phone_Call_Service SHALL place at most one call per Rescue_Round, at most one active call at a time, and at most PHONE_MAX_CALLS_PER_HOUR calls per hour (default 6), so that the Twilio trial credit is never exhausted by a loop.
3. WHEN Twilio requests the call's TwiML, THE Phone_Call_Service SHALL answer with `<Connect><ConversationRelay>` pointing at its own `wss://` WebSocket URL, with the Loan id and call direction as `<Parameter>` elements.
4. WHEN the ConversationRelay session sends its setup message, THE Phone_Agent SHALL speak the opening summary from live data: the Loan is close to liquidation, its Health_Factor, and the Rescue_Round state with sealed bid count and seconds left, or the best fee once bids are revealed.
5. WHEN the Borrower speaks, THE Phone_Agent SHALL handle the transcript with the same Intent_Parser, read-back, confirm-or-cancel rule and Mandate_Guard as the Call_Screen (Requirements 10 and 11), including "land it", "accept the best rescue", "top up <amount>", "confirm" and "cancel".
6. FOR ALL transcripts, THE Phone_Agent SHALL emit an execute effect only for a Fund_Moving_Intent that was read back, followed by an utterance parsed as confirm, and allowed by the Mandate_Guard against a fresh read of the Loan (invariant).
7. IF a confirmed top-up is over the per-command voice limit or the remaining Top_Up_Reserve, THEN THE Phone_Agent SHALL refuse it on the call, send nothing, and say that it needs the Borrower's wallet signature in the Cockpit_UI.
8. WHEN the Borrower says "top up" without an amount, THE Phone_Agent SHALL ask for the amount and state the per-command voice limit, and SHALL treat the next utterance that is only a number as "top up <number> tBTC", which is then read back and needs confirm.
9. WHEN an executed action settles on Hedera testnet, THE Phone_Agent SHALL say the result and the new Health_Factor, and SHALL post the transaction id to the Call_Topic.
10. WHEN the Borrower calls the Twilio number from the Verified_Number, THE Phone_Call_Service SHALL connect the same conversation for the configured Loan, so the Borrower can ask "how is my loan".
11. IF an inbound call comes from a number other than the Verified_Number, THEN THE Phone_Call_Service SHALL say that the line serves only the registered Borrower and hang up, without reading any Loan data.
12. THE Phone_Brain SHALL use Claude when ANTHROPIC_API_KEY is set, otherwise Gemini when GEMINI_API_KEY is set, otherwise the deterministic templates; it SHALL only rephrase template facts or answer open questions from a fact sheet, and its output SHALL pass the number guard or the template is spoken.
13. IF the Phone_Brain does not answer within 2 seconds, THEN THE Phone_Agent SHALL speak the template, so that every reply starts within 2.5 seconds of the end of the Borrower's speech.
14. THE Phone_Brain output SHALL never decide an Intent type, an amount, or whether an action runs (Requirement 11.10).
15. THE Phone_Call_Service SHALL validate the X-Twilio-Signature of every webhook request and of the WebSocket handshake against TWILIO_AUTH_TOKEN and the public URL, and SHALL reject requests with a missing or wrong signature with HTTP 403.
16. THE Phone_Call_Service SHALL post a Call_Event to the Call_Topic for call placed, ringing, answered, every utterance heard with its Intent type, every reply spoken, every action taken or refused with its transaction id or reason, recording available, and call ended; phone numbers SHALL be masked to the last 4 digits.
17. THE Cockpit_UI SHALL show a live phone call panel with the call status and the transcript, read from the Call_Topic on the mirror node and, when configured, from the Phone_Call_Service event stream, with HashScan_Links for every action transaction and Call_Event.
18. THE Phone_Call_Service SHALL record outbound calls with Twilio call recording and post the recording id and duration as a Call_Event, and THE Cockpit_UI SHALL label the call "Recorded with Twilio call recording".
19. THE Phone_Call_Service SHALL use only a Twilio trial account and free trial credit, buy nothing, and work on Hedera testnet only.
20. THE Repository SHALL contain docs/PHONE_CALL.md with the exact setup steps: Twilio trial signup, verifying the Borrower's own number, the AI/ML addendum for ConversationRelay, Geo Permissions for India, a free tunnel (cloudflared quick tunnel or ngrok free), `pnpm phone`, and triggering a crash, and SHALL note that the Twilio trial announcement plays before the agent speaks.
21. WHERE the Twilio account is a trial that blocks `<ConversationRelay>`, THE Phone_Call_Service SHALL run the same conversation over `<Say>` and `<Gather input="speech">` turns (PHONE_MODE=gather), with the same Intent_Parser, read-back, confirm and Mandate_Guard, and SHALL end the call with a spoken goodbye before the trial's 10-hop limit.
