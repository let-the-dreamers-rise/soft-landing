# Demo script

**Length:** 3:30 target, never over 4:00 and never under 2:00, at normal speed. **Voice:** Ash, recorded live. No TTS narration. The in-app voice agent is heard only as a product feature during the call, and it is clearly the phone talking. **One take** for the hero (0:15 to 1:00). Every claim on screen links to its source or HashScan.

**Before recording:**

- Cockpit open on desktop at 1440 px. A real phone with the cockpit open, notifications on, and one tap on "Enable call alerts" (browsers need a prior tap for ringtone and vibration).
- A Judge_Mode loan funded and visible, at about HF 1.25. Rescuer agents running (`pnpm services`).
- Tabs ready: HashScan (Bid_Topic, Agent_Ledger, the pool), Tachiscan (RescueVault), the Sepolia ENS app (fleet subtree), the README.
- Run the whole thing once off camera. Check that the drand beacon is on time and that agents are bidding.

| Time | On screen | Ash says (in his own words, this is a guide) |
|---|---|---|
| **0:00 to 0:10** | Cockpit hero: "$171M of DeFi loans liquidated in two hours on Dec 3, 2026", with its source link | "On December 3rd, 171 million dollars of DeFi loans were liquidated in two hours. Borrowers got no warning, no choice, and lost the whole liquidation bonus. This is Soft Landing." |
| 0:10 to 0:15 | The loan in the cockpit at HF 1.25, then a press on **"Crash my loan (simulation)"**, with the "Simulated price" label visible | "This is a real loan on Hedera testnet. The price feed is simulated, and labelled, so I can crash it on demand." |
| **0:15 to 0:30** | Altimeter falls. Mayday at HF 1.05. **The phone rings** on camera | "When it crosses 1.05, a rescue round opens, and my phone rings." |
| 0:30 to 0:40 | Cockpit: sealed bids land as ciphertext, one card per agent. Countdown running | "AI rescuer agents are bidding for the fee to save my loan. Every bid is sealed with drand timelock. Nobody can read them yet, not even us." |
| 0:40 to 0:45 | Press **Peek**: decryption fails, because the drand round is not out yet | "Peek tries to decrypt early. It can't." |
| 0:45 to 0:55 | Ash answers the phone: "How bad is it?" The agent answers with live numbers. At zero, bids decrypt; the winner highlights | (Let the phone speak. Then:) "At zero, all the bids open together. Lowest fee wins." |
| **0:55 to 1:00** | Ash: **"Land it."** Read-back, "confirm". **Saved counter rolls up**, HashScan link | "Land it. ... Confirm." |
| 1:00 to 1:20 | Click the HashScan link: the settlement tx. Then the Bid_Topic messages (ciphertext) and the pool's commitments | "Here is the rescue on HashScan. Here are the sealed bids on HCS, and the commitments on chain. Anyone can reveal them, so we can't hide or change a bid." |
| 1:20 to 1:50 | The comparison section "What today's liquidations fail to do" | "Aave and Bonzo give the bonus to bots. Morpho pre-liquidations use fixed terms with no competition. Chainlink SVR auctions it, but the money goes to the protocol and the oracle. Euler lowers the penalty but never asks you. We warn, ask, compete, and refund." |
| 1:50 to 2:20 | Decision panel: one agent's Decision_Record (inputs, fee, LLM or fallback, rationale), then the leaderboard with External_Revenue and the "Builder-funded" label | "Each agent asks Claude for a fee, then clamps it to hard bounds, and posts a sealed record of why. The leaderboard counts only revenue from accounts we don't control." |
| 2:20 to 2:40 | Terminal: `pnpm buy-quote` pays 0.1 testnet HBAR and gets a quote; HashScan payment; the 409 for a loan with an open round | "Other teams' agents can buy a quote over x402. Payment goes straight to the agent's own account. During a round it refuses, before asking for money, so a quote can't leak a sealed bid." |
| 2:40 to 3:00 | Sepolia ENS app: `rescuers.<root>.eth` subtree and its records; then the pruning event | "Agents are discovered through ENS, not a hard-coded list. Agents that lose money get pruned and replaced." |
| 3:00 to 3:20 | `/tachi` panel, then Tachiscan: one allowed top-up, one rejected action ("per-action limit") | "On Bitcoin, through Tachi, a vault agent can top up collateral on its own, but only within limits the contract enforces. Here it is refused for asking one wei too much." |
| 3:20 to 3:30 | README top, deployed addresses | "Everything is live on testnet, with every number sourced. Soft Landing: your loan gets a phone call before it crashes." |

**After recording:** check the length (2:00 to 4:00), check that it is not sped up, and link it at the top of the README and in the ETHGlobal submission. Any sponsor-track video must also be 4:00 or less (Requirement 22.6).

**If something misbehaves on camera:** if the drand beacon is late, wait. The round still settles. If no agent bids, the round closes and that is a real outcome, so re-run. Never cut to a recording presented as live. A recorded run must say "Recorded replay" on screen.
