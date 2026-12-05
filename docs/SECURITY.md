# Security

Soft Landing runs on **Hedera testnet**, **Tachi Bitcoin Signet** and **Ethereum Sepolia** only. Every token has no real value, and nothing here has been audited. This document covers key custody, spending controls, the services we trust, and known limitations. Report problems to the repository owner. Do not test against anything but these test networks.

## Key custody

| Key | Held by | Used for | Exposure |
|---|---|---|---|
| Hedera operator (`OPERATOR_ID`, `OPERATOR_KEY`) | Services host env, never in git | Deploys, HCS topic creation, Judge_Mode funding, HCS fees for ledger and decision messages | Server-side only |
| `EVM_PRIVATE_KEY` | Deployer's machine | Foundry deploy scripts through hashio | Never on the web host |
| Rescuer and liquidator agent keys | Services host env, one per agent | Each agent's own bids, commits, repayments and payments | Each key only controls that agent's own testnet balance |
| Judge_Mode session Agent_Delegate | The visitor's browser tab (`sessionStorage`) | Accepting a rescue or a mandate-limited top-up for that visitor's loan | Lost when the tab closes. The visitor can replace it on chain with `updateMandate` |
| Visitor wallet ("Use my own wallet") | The visitor's own wallet | Their faucet claim and their own loan | We never see it. Writes go through `getHederaWalletClient()`, which re-reads the chain id at call time and refuses anything but 296 |
| `TACHI_BORROWER_KEY`, `TACHI_AGENT_KEY` | Services host env | BIP-340 signing of RescueVault transactions on Tachi Signet | Signet sats only. The agent key can act only within the Vault_Mandate |
| `BUYER_PRIVATE_KEY` (`scripts/buy-quote.ts`) | The buyer's machine | Paying for a Rescue_Quote over x402 | The client refuses mainnet, non-HBAR assets and prices above `--max` |
| `ANTHROPIC_API_KEY` | Vercel and services env, server-side only | Voice phrasing and rescuer fee proposals | Never sent to the browser. `/api/llm` is rate-limited per IP |

`.env` is git-ignored. `.env.example` lists every variable with no values.

## Spending controls

**On-chain, enforced by contracts:**

- **Rescue_Mandate** (`LendingPool.sol`): the borrower sets the maximum rescue fee (always below the 10% Max_Bonus), the target health factor, auto-accept, the Agent_Delegate and a per-command top-up limit. The delegate can never exceed it.
- **Commit-reveal**: a reveal must match the bidder's on-chain `keccak256` commitment. Bids over the round's fee cap are excluded.
- **Protocol fee**: owner-set, capped at `MAX_PROTOCOL_FEE_BPS = 2000` (20%). It applies only to rescue fees and refunds, never to principal, and is emitted on every charge.
- **TestTokenFaucet**: one claim per account per 24 hours, with a descriptive `ClaimTooSoon` revert. The faucet never mints. It only hands out its pre-funded balance.
- **RescueVault** (`contracts/src/tachi/RescueVault.sol`), seven guards on every agent action: mandated caller, allowed action type, allowed destination (at most 4, never the vault itself), non-zero amount, per-action limit, the borrower's own vault balance, and a **sliding** 24-hour amount and count limit. A sliding window means no reset boundary to exploit, so no 24-hour interval can move more than the daily limit. The Foundry suite proves this with an invariant, a model-based fuzz of random action sequences (`RescueVaultFuzz.t.sol`), and checks that a rejected action changes no balance. The borrower can always withdraw their own balance, and only the borrower can change the mandate.
- **Gas cap**: every Tachi transaction, deployment included, is under 1,000,000 gas (`test_Gas_*`, and a live signet simulation in `services/src/tachi/live.tachi.test.ts`). The executor never sets a gas limit above the cap.

**Off-chain, enforced by our code before anything is sent:**

- **Voice**: the LLM only rephrases. Amounts come from a deterministic grammar parser, are read back, need a spoken "confirm", and pass the Mandate_Guard against on-chain state first. A number guard rejects any LLM reply that adds or drops a number.
- **Fee_Bounds**: every LLM fee proposal is clamped to the agent's bounds and marked when clamped. A failed or slow (over 4 s) LLM call falls back to the deterministic strategy.
- **Rescue_Quote_API**: answers `409` for a loan with an open round **before** asking for payment, fails closed (`503`, no payment requested) if the pool cannot be read, computes the quote **before** settling payment so a failure never takes money for nothing, and re-checks for an open round just before settlement.
- **Vault_Agent**: sizes every proposal inside the mandate it reads from chain, refuses to run with a key that is not the mandated agent, and stops loudly if an out-of-mandate demo action ever succeeds.
- **Chain pinning**: the web app writes only to chain 296. The Tachi panel never writes, and the Vault_Agent talks only to the Tachi Signet RPC.

## Trusted services

| Service | Trusted for | If it fails or lies |
|---|---|---|
| **drand quicknet** | Publishing the beacon at each round's end so sealed bids open | Reveals are delayed. The specified backstop path covers liquidation. drand cannot forge a bid, because commitments are on chain |
| **Hedera mirror node** | Reading HCS bids, Mayday and ledger messages | Services and the UI stall. Anyone can use another mirror |
| **hashio JSON-RPC relay** | Sending EVM transactions and reads on chain 296 | Transactions fail. Any Hedera JSON-RPC relay works |
| **SimulatedFeed owner** (us) | The test price | A wrong price triggers wrong rescues. This is labelled as simulated; mainnet needs a production oracle |
| **Blocky402 facilitator** | Verifying and settling x402 HBAR payments for quotes | No quote is sold. We never return a quote without a successful settlement |
| **Anthropic API** | Phrasing and fee proposals | Template replies and deterministic fees are used instead |
| **Tachi Signet RPC** | Vault reads and transaction broadcast | Vault actions pause. The contract's guards do not depend on the RPC |
| **Our watcher, settler and agents** | Convenience only | Opening rounds and revealing are permissionless |

## Known limitations

- **Unaudited, testnet only.** Not for real funds.
- **The SimulatedFeed is centralised.** Its owner controls the price. This is acceptable only because it is labelled and testnet.
- **The Tachi link is off-chain.** The Vault_Agent connects the Hedera loan and the Tachi vault. No bridge or proof moves collateral between them, and the escrow destination is a stand-in.
- **The Agent_Delegate session key lives in the browser** for Judge_Mode convenience. A malicious extension in that tab could use it, but only within the mandate.
- **Commit-reveal timing.** A bidder can withhold its reveal. The bid is then excluded, which can leave a round with no valid bid.
- **The Agent_Ledger is self-reported.** Each entry carries a transaction reference that anyone can check on HashScan, but the ledger topic itself does not verify entries.
- **Rate limits are per IP and in memory.** They are not a defence against a determined attacker on a public deployment.
- **Owner powers** (protocol fee, feed, faucet refills) sit with a single key. Mainnet needs a timelock and multisig (roadmap stage 6 in `docs/STARTUP.md`).
