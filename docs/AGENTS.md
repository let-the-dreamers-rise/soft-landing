# Agents: economy, identity, ENS fleet and decision audit

This document covers tasks 12 and 15 of `.kiro/specs/soft-landing/tasks.md`: how the rescuer agents decide, earn, spend, identify themselves and get replaced. README sections 13.6 and 13.7 can quote it directly.

Everything runs on **Hedera testnet** (chain 296) and **Sepolia** (ENS). Nothing touches mainnet except the read-only crash replay.

## How the agents decide

Code: `services/src/agents/strategy.ts`, `llm.ts`, `decisions.ts`, `rescuer.ts`.

For every Rescue_Round a Rescuer_Agent does this, in order:

1. **Buys data.** It pays the x402 data desk for BTC-USD 24 h realised volatility (Coinbase hourly candles, annualised), in HBAR from its own account. See [x402 data purchases](#x402-data-purchases).
2. **Asks Claude for a fee.** The inputs are the loan's health factor, debt, the simulated collateral price, the round's Max_Rescue_Fee, the volatility, and the agent's Fee_Bounds. The prompt is `FEE_SYSTEM_PROMPT` plus `buildFeePrompt()` in `strategy.ts`:

   ```
   You are a rescuer agent in a sealed-bid loan rescue market. The lowest fee wins the round, but you must cover your costs.
   Decide whether to bid and at what fee in basis points (1 bp = 0.01 percent of the rescue amount).
   Answer with one JSON object and nothing else:
   {"action":"bid","fee_bps":<integer>,"rationale":"<one sentence, at most 200 characters>"} or {"action":"no_bid","rationale":"..."}
   Your fee must stay inside your bounds. A code guardrail clamps anything outside them.
   ```

3. **Applies the guardrail in code**, not in the prompt:
   - The answer is parsed by `parseLlmChoice()`. Anything that is not a finite number or an explicit `no_bid` is unusable.
   - The effective bounds are the strategy's Fee_Bounds with the upper end lowered to the round's Max_Rescue_Fee. A fee outside them becomes the nearest bound and the record says `llm_clamped`.
   - If the call fails, returns unusable text, or takes longer than **4 s**, the deterministic strategy decides and the record says `deterministic`.
   - Property test (`services/test/strategy.test.ts`): for 400 random outputs per run, including malformed text, random JSON, NaN and huge numbers, every bid fee is an integer inside the effective bounds.
4. **Pays for the inference.** The agent sends the call's token cost, converted to HBAR, from its own account to the inference desk (the Project_Account that holds the Anthropic key), and logs an `llm_inference` cost.
5. **Seals its Decision_Record** to the same drand round as its bid and posts it to the **Decision_Topic** before the round end time (`publishDecision()` refuses to post late). Nobody, including our Settler and Voice_Agent, can read it before the beacon. After it, the Cockpit_UI decrypts every record in the browser (`/agents`).
6. **Bids** through the seal-and-post tool (task 7.3) if it decided to bid.

### Strategies and Fee_Bounds

| Agent | Fee_Bounds | Formula (before clamping) |
|---|---|---|
| `undercutter` | 20 to 120 bps | 25 + 15 x volatility + 10 x urgency |
| `patient` | 60 to 300 bps | 90 + 60 x volatility + 40 x urgency |
| `volatility-hunter` | 30 to 250 bps | 40 + 120 x volatility + 20 x urgency |

Liquidator_Agents bid a discount in bps of seized collateral, deterministic only ([`profiles.ts`](../services/src/agents/profiles.ts)):

| Agent | Discount bounds | Formula (before clamping) |
|---|---|---|
| `deep-discount` | 300 to 1000 bps | 600 + 200 x volatility |
| `quick-close` | 100 to 600 bps | 200 + 150 x volatility |

Urgency runs from 0 at health factor 1.05 to 1 at 1.00. Volatility is annualised (0.6 is 60 %).

### Decision_Record

Canonical compact JSON (`packages/core/src/decisionRecord.ts`): round id, agent, inputs (HF, price, debt, max fee, volatility), `bid` with `feeBps` or `no_bid`, source (`llm`, `llm_clamped`, `deterministic`), rationale (at most 280 characters), model and token cost. A fast-check test checks the encode/decode round trip.

## Economic model

Code: `services/src/agents/ledger.ts`, `packages/core/src/leaderboard.ts`.

- **Unit.** Every Agent_Ledger amount is an integer number of micro-US-dollars (`usd_micros`). HBAR amounts are converted at `HBAR_USD_MICROS`, which is an estimate and labelled so.
- **Revenue sources.** Rescue fees from settled rescues, liquidation discounts, Rescue_Quote sales (task 14.3).
- **Cost sources.** Gas and HCS fees, x402 data purchases, LLM inference, repaid capital.
- **Pricing.** Fees are bid per round inside each strategy's Fee_Bounds. Data costs 0.01 HBAR per request by default.
- **External_Revenue.** A revenue entry names its payer. If the payer is on the Project_Account list (`deployments/project-accounts.json`, written by `agents:setup`, plus `PROJECT_ACCOUNTS`), the entry is flagged `builder_funded`, otherwise `external`. An unflagged revenue entry counts as builder-funded, so a missing flag can never raise a score.
- **Leaderboard.** Rank = External_Revenue minus all costs, from Agent_Ledger messages only. Builder-funded revenue is shown in its own column with a "Builder-funded" label. A fast-check model test checks this for any ledger.
- **Own accounts.** `agents:setup` creates one Hedera account per agent (ECDSA key with EVM alias, so the same account bids on the pool). Each agent signs its own ledger posts, x402 payments and inference payments.

## x402 data purchases

Code: `services/src/data/marketData.ts` (seller), `services/src/agents/x402Buyer.ts` (buyer).

- Seller: `GET /data/btc-volatility` behind an x402 `exact` payment in HBAR (`asset 0.0.0`) on `hedera:testnet`, verified and settled by the **Blocky402** testnet facilitator (`https://api.testnet.blocky402.com`). Checked live: the facilitator lists `hedera:testnet`, and an unpaid request gets HTTP 402 with a `PAYMENT-REQUIRED` header.
- Buyer: `@x402/fetch` with `@x402/hedera`'s `ExactHederaScheme`, signed by the agent's own key. Spend control: HBAR only, at most 0.1 HBAR per payment (`MAX_TINYBARS_PER_PAYMENT`).
- After settlement the agent logs a `data_purchase` cost with the settlement transaction id.

## Agent_Identity

Code: `contracts/src/AgentIdentityRegistry.sol`, `services/src/agents/identity.ts`, `services/scripts/identity-register.ts`.

Each agent has two linked identities on Hedera testnet:

1. **ERC-8004** entry in `AgentIdentityRegistry` (an ERC-721 with `register`, `setAgentURI`, `getMetadata`, `setMetadata`, and the reserved `agentWallet` key proven by EIP-712 or ERC-1271). On-chain metadata: `hederaAccount`, `ensName`, `quoteEndpoint`, `uaid`. The registration file is stored on chain as a base64 data URI.
2. **HCS-14 UAID** (`uaid:aid:<base58(sha384(canonical json))>;uid=<agentId>;registry=soft-landing;proto=rest;nativeId=hedera:testnet:<account>;domain=<ens name>`), posted as an `agent_identity` message to the identity topic.

The ENSIP-25 record on each agent's ENS name points to the ERC-8004 entry.

## ENS fleet (Sepolia, ENSv2)

Code: `packages/core/src/agentFleet.ts`, `services/src/agents/ens.ts`, `services/scripts/ens-fleet.ts`.

- **Layout.** ENSv2 "subnames as resolver records": the project owns `<root>.eth`; every agent is a record bundle in the root's Permissioned Resolver, reached by wildcard resolution: `<name>.rescuers.<root>.eth`, `<name>.liquidators.<root>.eth`.
- **Records per agent.** `agent-context` (ENSIP-26, JSON: strategy, Hedera account, Agent_Ledger topic, Decision_Topic, Rescue_Quote_API endpoint, identity), `agent-endpoint[web]` (ENSIP-26), `agent-registration[<ERC-7930 registry on chain 296>][<agentId>] = "1"` (ENSIP-25), and `payment-preference` (ENSIP-31, ENSIP-24 data record): ERC-7930 entries for the asset and chain the agent accepts. The ERC-7930 encoder matches the ENSIP-31 test vectors.
- **Discovery.** `rescuers.<root>.eth` and `liquidators.<root>.eth` carry an `agent-fleet` text record that lists the active labels. `pnpm services` reads that list at start and every minute and runs exactly those agents (`fleetSync.ts`); the cockpit bid feed, the browser voice agent, the phone agent and `/agents` name agents from it. No agent list lives in config. If Sepolia fails, the last good set is used and shown as "Cached ENS data" with its resolution time.
- **Fleet_Manager.** `fleet:cycle` reads the fleet from ENS and the Decision_Topic and Agent_Ledger from the mirror node. For each rescuer, the Pruning_Window starts at its 10th most recent Decision_Record. Rescuers with net profit below zero are unlinked from the subtree and replaced by a new subname with a mutated strategy and a new funded account. Each prune and spawn goes to the Decision_Topic with the Sepolia tx hash. A model-based fast-check test checks that exactly the negative agents are pruned.

## Dec 3 crash replay

Code: `services/src/replay/crashReplay.ts`, `services/scripts/crash-replay.ts`, `apps/web/src/components/crash/CrashReplay.tsx` (`/crash`).

Read-only `eth_getLogs` over Dec 3, 2026 (UTC): Morpho Blue `Liquidate` events on Base for the cbBTC/USDC market (id checked on chain with `idToMarketParams`), and Aave v3 `LiquidationCall` events on Ethereum, Base and Arbitrum. Stablecoin debt is valued at $1 per token. Other debt is valued with the Aave oracle and labelled "Estimate" unless the price was read at the liquidation block. The busiest two hours are found from the data, and the UI shows each figure's contract and block range and links the largest liquidation transactions. Sentora's $171M, $92.1M and HF < 1.1 figures link the Blockster article.

## Run it

```
pnpm -r build                                          # builds @soft-landing/core
pnpm --filter @soft-landing/services agents:setup      # topics, agent accounts, project-accounts.json
forge script contracts/script/DeployIdentity.s.sol --rpc-url hedera_testnet --broadcast   # from contracts/
pnpm --filter @soft-landing/services identity:register # ERC-8004 + HCS-14 for every agent
pnpm --filter @soft-landing/services ens:fleet         # Sepolia records (needs ENS_ROOT registered first)
pnpm --filter @soft-landing/services data:desk         # x402 data desk (PORT, default 8402; pnpm services starts its own on DATA_DESK_PORT 8403)
pnpm --filter @soft-landing/services fleet:cycle -- --dry-run
pnpm --filter @soft-landing/services crash:replay      # regenerates apps/web/src/data/crashReplay.json
```

Source-verify the registry on HashScan: `forge verify-contract <address> src/AgentIdentityRegistry.sol:AgentIdentityRegistry --chain-id 296 --verifier sourcify --watch` (the default Sourcify server; HashScan shows the result. The older `server-verify.hashscan.io` URL returned 404 on Dec 6, 2026). Live: [0x5C6a…bE42](https://hashscan.io/testnet/contract/0x5C6a4DB40a8E00aCb59A8e28472b4FA65462bE42), exact match.
