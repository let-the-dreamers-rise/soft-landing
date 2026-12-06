# Demo script

**Length:** 3:30 target. Never under 2:00 or over 4:00, at normal speed (ETHGlobal rejects anything outside 2 to 4 minutes; Hedera's tracks allow up to 5, so one cut serves every track).
**Voice:** Ash, recorded live, in his own words. No TTS narration and no AI voice-over. The only synthetic voice is the agent on the phone call, which is a product feature and is clearly coming from the phone's speaker.
**The hero is a real phone call.** A real phone, on camera, rings because a loan on Hedera testnet is about to be liquidated, and Ash talks to his agent live: questions, "land it", "confirm". From the Dec 3 number to the HashScan link, the hero is **one take**: one continuous shot of the phone next to the cockpit, with its **Phone call** panel showing the transcript as it happens.

## What a judge must see

1. A real number from a real crash (0:00).
2. A real phone ringing on camera (by about 0:15), because a real call was placed by Twilio from our phone agent.
3. A live two-way conversation about the loan, with live numbers, the transcript landing in the cockpit and on HCS.
4. Sealed bids landing as ciphertext, and Peek failing.
5. The bids decrypting at zero, and the agent saying the winner on the call.
6. Ash saying **"land it"**, the spoken read-back, and "confirm".
7. The Saved counter rolling up to **$X kept by you**, with its HashScan link, while the agent says the new health factor.

### "Returned" or "kept"

Be exact on camera, because judges check. In a **rescue**, nothing is taken and then given back: the borrower pays the small winning fee and **keeps** the liquidation bonus a bot would have taken. The counter says "Saved", and Ash says "kept". In a **liquidation auction** (when the rescue fails and HF drops below 1), the unused bonus really is **refunded**: the counter says "Refunded". The main take uses the rescue.

### What $X will be

$X is whatever the live settlement produces; read it off the Saved counter. For scale: the call-lab loan (1 tBTC collateral, 47,000 tUSD debt, LT 0.8, price crashing to 61,100, Max_Bonus 10%, winning fee 210 bps, target HF 1.25) needs a 22,784 tUSD repay, and the Saved estimate is **$4,221.54** (`rescueRepay` and `savingsEstimate` in `@soft-landing/core`). It is labelled "Estimate".

## Set-up (before recording)

- **Phone service:** `pnpm phone` running behind the tunnel (`docs/PHONE_CALL.md`), banner showing the mode, the brain and the Call_Topic. `GET /healthz` answers. One full test call done off camera, so your number is verified, India is enabled and the trial announcement is expected.
- **Desktop:** cockpit at 1440 px (`pnpm web`, so the tunnel URL is current), with `NEXT_PUBLIC_PHONE_CALLS=1` and `NEXT_PUBLIC_CALL_TOPIC_ID` set. Tabs ready: HashScan (pool, Bid_Topic, Call_Topic, Agent_Ledger, Decision_Topic), the README.
- **Loan:** **Get a test loan (agent calls my phone)**. Its delegate is the Phone_Agent, so the call can act within the mandate.
- **Phone:** your verified phone, ringer and volume up, speaker on, face up next to the screen. Do not open the browser call screen: on a phone loan it stays quiet, and the agent is on the real call.
- **Camera:** one wide shot that holds the phone and the screen, plus screen capture at 1440 px. The phone's speaker must be audible.
- **Services:** `pnpm services` with three rescuer agents. Check on HashScan that the Bid_Topic receives messages.
- **Timing:** the crash takes 20 s to reach HF 1.03; the rescue round is 30 s; drand publishes every 3 s. The phone rings as soon as you crash, so the call is up before the round opens. The trial announcement takes about 8 s and needs one key press. Do one full run off camera and note the gaps.
- **Gather mode (trial):** the agent answers when you speak and says round news at your next turn. Speak promptly after each answer, and keep to about 8 turns: the trial ends a call after 10 webhook hops. Relay mode (upgraded account) streams and needs none of this.

## The take

| Time | On screen | Ash says (a guide, in his own words) | The phone says (product, live data) |
|---|---|---|---|
| **0:00 to 0:08** | Cockpit hero: "$171M of DeFi loans liquidated in two hours on Dec 3, 2026", source link visible | "On December 3rd, a hundred and seventy-one million dollars of DeFi loans were liquidated in two hours. Nobody was warned, nobody was asked, and the bots kept the whole bonus. This is Soft Landing." | |
| 0:08 to 0:12 | Ash presses **"Crash my loan (simulation)"**. "Crash simulation" and "Simulated price" are visible. The altimeter falls. The judge panel says "Your phone is ringing" | "A real loan on Hedera testnet. The price is simulated, and labelled, so I can crash it." | |
| **0:12 to 0:22** | **The phone rings on camera.** The cockpit's Phone call panel shows "Calling…", then "Ringing", each line with an HCS link | (Picks up, speaker on.) "My agent is calling." | Twilio's trial announcement. Ash presses a key. |
| **0:22 to 0:32** | Panel: "On the call", the agent's line appears as it is spoken | | "Soft Landing calling, on Hedera testnet. Hi, it's your Soft Landing agent. Your loan is about to be liquidated: its health factor is 1.03…" |
| 0:32 to 0:42 | Rescue round opens; sealed bid cards land as ciphertext with HCS sequence numbers | "What are the bids?" | "Three sealed bids have landed. Nobody, including me, can read them for 21 more seconds." |
| 0:42 to 0:47 | Ash presses **Peek**. "Too early: drand round N is not published yet" | "Peek tries to open them early. It can't. Not me, not you, not even us." | |
| 0:47 to 1:00 | Countdown to zero. Bids **decrypt at once**. Lowest fee highlights; reveal and finalize tx links appear | "How bad is it if I do nothing?" | The loss at the 10% bonus and the fallback refund, both said as estimates. Then: "The bids are open. Undercutter won with a 2.1 percent fee… Say land it to accept." |
| **1:00 to 1:08** | Panel: "Borrower: Land it. (command: land it)" | **"Land it."** | "Land it and accept the rescue. Say confirm to proceed." |
| | | **"Confirm."** | "Confirmed. Sending now." |
| **1:08 to 1:18** | Panel: green "Done on Hedera testnet" row with **View on HashScan**. Altimeter climbs to 1.25. **Saved counter rolls up** to $X, "Estimate", HashScan link | (Clicks the HashScan link.) "And there's the rescue on chain." | "Landed. Undercutter repaid part of your debt for a 2.1 percent fee… Your health factor is now 1.25." |

**Cut point.** If anything in the hero goes wrong, restart the whole take. Do not splice two takes.

The phone's numbers above are the call-lab loan's. On camera the agent speaks whatever the live loan and mandate say; never script numbers into it.

**Optional 10-second insert at 1:18 (if time allows):** "Top up 1 tBTC." The agent reads it back; "Confirm." The agent refuses: over the 0.05 tBTC voice limit, nothing sent, sign with your wallet in the cockpit. This shows the safety limit live.

## The rest of the video

| Time | On screen | Ash says |
|---|---|---|
| 1:20 to 1:40 | HashScan: the settlement tx, the Bid_Topic ciphertext, then the **Call_Topic**: the call's events, "heard: land it", the action with the same tx hash | "Every bid is on Hedera Consensus Service, sealed. And so is the call: what I said, what the agent said, and the transaction it sent. Anyone can check that the agent only did what I confirmed." |
| 1:40 to 2:00 | Cockpit section "What today's liquidations fail to do" | "Aave and Bonzo give the bonus to whoever liquidates first. Morpho pre-liquidations use fixed terms with no competition. Chainlink SVR runs an auction, but the money goes to the protocol and the oracle. Euler lowers the penalty, but never asks you. We warn you, ask you, make agents compete, and give back what they don't need." |
| 2:00 to 2:25 | Code: `services/src/phone/phoneTurn.ts` and the fast-check property; then the decision panel | "The voice can never go past the mandate. Every command is parsed by a fixed grammar, read back, confirmed, and checked against the mandate on chain; the language model only words the answers. The rescuer agents ask Claude for a fee, hard bounds clamp it, and they post a sealed record of why." |
| 2:25 to 2:40 | Terminal: `pnpm buy-quote` pays 0.1 testnet HBAR through Blocky402 and gets a quote; the HashScan payment; then the 409 for a loan with an open round | "Other teams' agents can buy a rescue quote over x402. The payment goes to the agent's own account. While a round is open it refuses before asking for money, so a quote can't leak a sealed bid." |
| 2:40 to 2:55 | Sepolia ENS app: the `rescuers.<root>.eth` subtree and its records; the pruning event on the Decision_Topic | "Agents are found through ENS, not a hard-coded list. Agents that lose money get pruned and replaced." |
| 2:55 to 3:12 | `/tachi` panel, then Tachiscan: one allowed top-up and one rejected action ("per-action limit") | "On Bitcoin, through Tachi, a vault agent can top up collateral on its own, but only inside limits the contract enforces. Here it asks for one unit too much and the vault refuses it." |
| 3:12 to 3:30 | README top: deployed addresses, the judge path, `docs/PHONE_CALL.md` | "Everything is live on testnet, and every number is sourced. Soft Landing: your loan gets a phone call before it crashes." |

If a piece (ENS, x402, Tachi) is not deployed by recording time, cut its row and close earlier, never under 2:00. Never show a "pending" row as live.

## Fallbacks for the hero (labelled, never presented as the live call)

- **Trial blocks the outbound call** (Twilio error in the `pnpm phone` log): record the inbound version instead. Ash crashes the loan, then calls the trial number and asks "How is my loan?". Ash says on camera: "On a Twilio trial I call the agent; on a paid line it calls me." Same conversation, same panel, same HCS trail.
- **No phone at all:** use the browser call screen (normal judge loan, "Enable call alerts"). Say it is the browser version.

## Alternative hero: the refund (liquidation auction)

Same take, but let the consent window run out, or say "do nothing", while the price keeps falling. HF crosses 1.00, a sealed liquidation auction opens, liquidator bids land as ciphertext, decrypt at zero, the lowest discount wins, and the counter reads **"Refunded $X"**. The agent says: "The loan was liquidated, but the winning liquidator only needed 3 percent of the 10 percent bonus. $X was returned to you." This is the literal "$X returned to you" moment. Put it at 1:00 to 1:30 after the rescue hero, not instead of it.

## After recording

- Check the length (2:00 to 4:00) and that it is not sped up.
- Link it at the top of the README and in the ETHGlobal submission. Sponsor-track videos must be 4:00 or less (Requirement 22.6).
- Make a 6 to 8 second GIF: phone ringing, "land it", the counter rolling up. `docs/media/hero.gif`.

## If something misbehaves on camera

- **The phone doesn't ring:** check the `pnpm phone` log. Tunnel restarted (new URL)? Hourly cap hit? Trial minutes used up (Console, Free units tracker)? Restart the take.
- **The agent says "I didn't catch that":** say the command again, plainly. Speech-to-text dropped a word; the parser refuses to guess.
- **The beacon is late:** wait; the agent says the winner when it lands.
- **No agent bids:** a real outcome. Restart.
- **The browser fallback does not ring:** the "Enable call alerts" tap was lost (for example after a reload). Tap it and restart.
- Never cut to a recording presented as live. A recorded run must say "Recorded replay" on screen.
