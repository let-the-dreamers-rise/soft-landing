# Tech steering
- Contracts: Solidity + Foundry on Hedera testnet EVM, via the JSON-RPC relay at https://testnet.hashio.io/api (chain id 296).
- Hedera SDK: @hiero-ledger/sdk for HCS topics and messages and for accounts. @hashgraph/hedera-agent-kit (V4) for the liquidator agents.
- Sealed bids: tlock-js with drand quicknet; encrypt each bid to the round's end time.
- Price: Pyth on Hedera testnet if reachable; otherwise an owner-updated feed with a labelled crash-simulation mode.
- x402 data purchases: @x402/hedera with the Blocky402 testnet facilitator.
- UI: Next.js on Vercel's free tier.
- Funding: Hedera Portal faucet, 100 HBAR a day.
- LLM: Claude via the Anthropic Messages API (Ash has API credits). Key in ANTHROPIC_API_KEY, model id in ANTHROPIC_MODEL (default a fast Haiku-class model from the Anthropic docs), server-side only. Used for voice replies (phrasing only) and rescuer fee decisions (clamped to Fee_Bounds). Each call logs token usage x price as a cost on the Agent_Ledger.
