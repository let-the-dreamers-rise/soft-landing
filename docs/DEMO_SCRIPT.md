# Demo script

**Length:** 3:30 target. Never under 2:00 or over 4:00, at normal speed (ETHGlobal rejects anything outside 2 to 4 minutes; Hedera's tracks allow up to 5, so one cut serves every track).
**Voice:** Ash, recorded live, in his own words. No TTS narration and no AI voice-over. The only synthetic voice is the in-app Voice_Agent on the phone, which is a product feature and is clearly coming from the phone.
**The hero is the phone call.** From the Dec 3 number to the HashScan link, everything in the first 60 seconds is **one take**: one continuous shot of a real phone next to the cockpit.

## What a judge must see in the first 60 seconds

1. A real number from a real crash (0:00).
2. A real phone ringing on camera (by 0:16).
3. A live conversation with the agent about the loan, with live numbers.
4. Sealed bids landing as ciphertext, and Peek failing.
5. The bids decrypting at zero.
6. Ash saying **"land it"**, the read-back, and "confirm".
7. The Saved counter rolling up to **$X kept by you**, with its HashScan link.

### "Returned" or "kept"

Be exact on camera, because judges check. In a **rescue**, nothing is taken and then given back: the borrower pays the small winning fee and **keeps** the liquidation bonus a bot would have taken. The counter says "Saved", and the agent says "you kept". In a **liquidation auction** (when the rescue fails and HF drops below 1), the unused bonus really is **refunded**: the counter says "Refunded", and the agent can say "returned to you". The main take uses the rescue. Use the alternative take below only once the liquidation auction is merged and deployed.

### What $X will be

$X is whatever the live settlement produces; read it off the Saved counter. For a sense of scale: the call-lab loan (1 tBTC collateral, 47,000 tUSD debt, liquidation threshold 0.8, price crashing to 61,100, Max_Bonus 10%, winning fee 210 bps, target HF 1.25) needs a 22,784 tUSD repay, and the Saved estimate is **$4,221.54** (computed with `rescueRepay` and `savingsEstimate` in `@soft-landing/core`). It is labelled "Estimate", because it is the counterfactual bonus minus the fee actually paid.

## Set-up (before recording)

- **Desktop:** cockpit at 1440 px, the Judge_Mode loan visible at about HF 1.25, "Simulated price" label in view. Tabs ready: HashScan (pool contract, Bid_Topic, Agent_Ledger, Decision_Topic, the settlement tx once it exists), Tachiscan (RescueVault), the Sepolia ENS app (fleet subtree), the README.
- **Phone:** a real phone, cockpit added to the home screen (it opens full screen from the web app manifest), notifications on, volume up, and one tap on **"Enable call alerts"** (browsers need that tap before they can ring or vibrate). Lock the screen orientation to portrait.
- **Camera:** one wide shot that holds the phone and the desktop screen together, plus screen capture of the desktop at 1440 px. The phone must be in frame and audible.
- **Services:** `pnpm services` running with three rescuer agents. Check on HashScan that the Bid_Topic receives messages.
- **Timing:** the rescue round is 30 s; drand quicknet publishes every 3 s; the settler reveals right after the beacon. Do one full run off camera and note how long the reveal and finalize transactions take on hashio. If finalize takes more than about 8 s, let the agent's line at 0:30 fill the gap rather than cutting.

## The take

| Time | On screen | Ash says (a guide, in his own words) | The phone says (product) |
|---|---|---|---|
| **0:00 to 0:08** | Cockpit hero: "$171M of DeFi loans liquidated in two hours on Dec 3, 2026", source link visible | "On December 3rd, a hundred and seventy-one million dollars of DeFi loans were liquidated in two hours. Nobody was warned, nobody was asked, and the bots kept the whole bonus. This is Soft Landing." | |
| 0:08 to 0:13 | Ash presses **"Crash my loan (simulation)"**. The "Crash simulation" banner and "Simulated price" label are visible. The altimeter falls | "This is a real loan on Hedera testnet. The price is simulated, and labelled, so I can crash it." | |
| **0:13 to 0:17** | HF crosses 1.05: Mayday. **The phone rings and vibrates** on camera. Cockpit: rescue round open, 30 s countdown | (Picks up the phone.) | Ringtone, then: "This is your Soft Landing agent. Your loan is at health factor 1.04 and falling." |
| 0:17 to 0:27 | Cockpit: sealed bid cards land one by one as scrambled ciphertext, each with its HCS sequence number | "How bad is it?" | "If it reaches 1.00 it gets liquidated, and a fixed bonus of about $4,700 goes to a bot. Three rescuers are bidding to save it. Their bids are sealed until the round ends." |
| 0:27 to 0:32 | Ash presses **Peek**. The card shakes: "Too early: drand round N is not published yet" | "Peek tries to open them early. It can't. Not me, not you, not even us." | |
| 0:32 to 0:43 | Countdown runs to zero | "What are the bids?" | "Nobody can know yet. They open together in eight seconds. Your mandate caps the fee at three percent." |
| **0:43 to 0:50** | Zero. The drand beacon arrives; all three bids **decrypt at once**, character by character. The lowest fee highlights. Reveal and finalize transactions appear with HashScan links | "At zero they all open together." | "Best offer: 2.1 percent, from the Undercutter agent. It repays 22,784 tUSD and lands you at 1.25. Say 'land it' to accept." |
| **0:50 to 0:55** | | **"Land it."** | "Rescue loan 7 with Undercutter at 2.1 percent, inside your three percent limit. Say 'confirm' to go ahead." |
| | | **"Confirm."** | |
| **0:55 to 1:00** | Settlement confirms. The altimeter climbs to 1.25. **The Saved counter rolls up** to $X with the "Estimate" label and its HashScan link | (Clicks the HashScan link.) | "Done. Your loan is at 1.25. You kept about $X that a liquidation would have taken." |

**Cut point.** If anything in 0:00 to 1:00 goes wrong, restart the whole take. Do not splice two takes of the hero.

The phone's lines above use the call-lab loan's numbers (fee 2.1%, a 3% mandate cap, $4,700 bonus). On camera the Voice_Agent speaks whatever the live loan and mandate say; do not script numbers into it.

## The rest of the video

| Time | On screen | Ash says |
|---|---|---|
| 1:00 to 1:20 | HashScan: the settlement tx, then the Bid_Topic messages (ciphertext with consensus timestamps), then the pool's commitments | "Here is the rescue on HashScan. Here are the sealed bids on Hedera Consensus Service, and here are their commitments on chain. Anyone can decrypt and reveal them after the round, so we can't hide, change or invent a bid." |
| 1:20 to 1:45 | Cockpit section "What today's liquidations fail to do" | "Aave and Bonzo give the bonus to whoever liquidates first. Morpho pre-liquidations use fixed terms with no competition. Chainlink SVR runs an auction, but the money goes to the protocol and the oracle. Euler lowers the penalty, but never asks you. We warn you, ask you, make agents compete, and give back what they don't need." |
| 1:45 to 2:10 | Decision panel: one agent's Decision_Record (inputs, LLM-proposed fee, clamp flag, rationale), then the leaderboard with External_Revenue and the "Builder-funded" label | "Each agent asks Claude for a fee, then hard bounds clamp it, and it posts a sealed record of why. The voice agent can't move money either: everything you say is parsed, read back, and checked against your on-chain mandate. The leaderboard counts only revenue from accounts we don't control." |
| 2:10 to 2:30 | Terminal: `pnpm buy-quote` pays 0.1 testnet HBAR through Blocky402 and gets a quote; the HashScan payment; then the 409 for a loan with an open round | "Other teams' agents can buy a rescue quote over x402. The payment goes to the agent's own account. While a round is open it refuses before asking for money, so a quote can't leak a sealed bid." |
| 2:30 to 2:50 | Sepolia ENS app: the `rescuers.<root>.eth` subtree and its records; the pruning event on the Decision_Topic | "Agents are found through ENS, not a hard-coded list. Agents that lose money get pruned and replaced." |
| 2:50 to 3:10 | `/tachi` panel, then Tachiscan: one allowed top-up and one rejected action ("per-action limit") | "On Bitcoin, through Tachi, a vault agent can top up collateral on its own, but only inside limits the contract enforces. Here it asks for one unit too much and the vault refuses it." |
| 3:10 to 3:30 | README top: deployed addresses, the judge path | "Everything is live on testnet, and every number is sourced. A lending protocol can put this in front of its liquidations. Soft Landing: your loan gets a phone call before it crashes." |

If the ENS or Tachi pieces are not deployed by recording time, cut their rows and close at about 2:50. Never show a "pending" row as if it were live.

## Alternative hero: the refund (only once the liquidation auction is live)

Same take, but let the consent window run out, or say "do nothing", while the price keeps falling. HF crosses 1.00, a sealed liquidation auction opens, liquidator bids land as ciphertext, decrypt at zero, the lowest discount wins, and the counter reads **"Refunded $X"**. The agent says: "The loan was liquidated, but the winning liquidator only needed 3 percent of the 10 percent bonus. $X was returned to you." This is the literal "$X returned to you" moment. Put it at 1:00 to 1:30 after the rescue hero, not instead of it.

## After recording

- Check the length (2:00 to 4:00) and that it is not sped up.
- Link it at the top of the README (replace the "Pending" row) and in the ETHGlobal submission. Sponsor-track videos must be 4:00 or less (Requirement 22.6).
- Make a 6 to 8 second GIF of 0:43 to 0:58 (bids decrypt, "land it", counter rolls up) for the README hero slot: `docs/media/hero.gif`.

## If something misbehaves on camera

- **The beacon is late:** wait. The round still settles; the agent fills the gap. Restart the take only if the wait passes about 15 s.
- **No agent bids:** the round closes with no winner. That is a real outcome. Restart.
- **The phone does not ring:** the "Enable call alerts" tap was lost (for example after a reload). Tap it and restart.
- Never cut to a recording presented as live. A recorded run must say "Recorded replay" on screen.
