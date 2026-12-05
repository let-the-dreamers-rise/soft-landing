# Needs Ash

Everything here was built to read its secret from `.env` and is covered by fixture or mock tests. Fill these in, then re-run.

| Item | Needed for | Env var | Status |
| --- | --- | --- | --- |
| Hedera testnet operator account (portal.hedera.com) | HCS topics, agent accounts, spike, e2e | `OPERATOR_ID`, `OPERATOR_KEY` | missing |
| Five agent accounts (3 rescuers, 2 liquidators), each its own ECDSA account | `pnpm services` | `RESCUER_n_*`, `LIQUIDATOR_n_*` (run `pnpm --filter @soft-landing/services bootstrap` after the operator is set) | missing |
| Funded EVM key on Hedera testnet | `forge script Deploy`, services txs | `EVM_PRIVATE_KEY` | missing |
| Anthropic key | voice phrasing and rescuer fee decisions (fallbacks used without it) | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | missing |
| Sepolia key and RPC | ENS fleet | see `.env.example` | missing |
| Pyth Hermes API key | optional live price | none (not built) | Hermes returns 401 without a key; SimulatedFeed is used and labelled |
