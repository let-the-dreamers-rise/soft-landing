# Contributing

Soft Landing is a loan-rescue market on Hedera testnet. It is built so a lending protocol can adopt the rescue auction as a module, so the module boundaries matter more than any single feature.

## Ground rules

- **Testnet and signet only.** Never put a mainnet key in `.env`, a test, a script or an issue. Every token in this repo is a test token with no value.
- **No secrets in code or logs.** Keys come from `.env` (see [.env.example](.env.example)); `ANTHROPIC_API_KEY` is read server-side only.
- **Label anything simulated.** If a price, loan or replay is not live chain data, the UI and the README say so ("Simulated price", "Crash simulation", "Demo data", "Recorded replay").
- **Every claim is sourced.** A real-world number in the UI or the docs links to its source. Our own arithmetic is labelled "estimate" and shows its inputs.
- **The LLM never moves money.** It may phrase replies and propose a fee. Deterministic code clamps the fee to Fee_Bounds, and the contract enforces the borrower's mandate. Keep it that way.

## Layout

| Path | What lives there | Depends on |
|---|---|---|
| `contracts/` | Foundry: `LendingPool` (loans, mandate, rescue rounds, liquidation auction, protocol fee), feeds, test tokens, faucet, Tachi `RescueVault` | nothing |
| `packages/core/` | Shared TypeScript: bid codec, tlock sealing, HF math (mirrors `HFMath.sol`), intents, mandate guard, HCS client, ABIs | contracts' ABIs (`scripts/gen-abi.mjs`) |
| `services/` | Watcher, settler, agents, x402 Rescue_Quote_API, Tachi Vault_Agent | core |
| `apps/web/` | Next.js cockpit and call screen | core |

Code in `contracts/` and `packages/core/` must not import from `services/` or `apps/web/`.

## Set up and verify

```bash
pnpm install
pnpm verify        # builds core, runs forge test and every Vitest suite, builds the web app
```

`pnpm verify` is what CI runs ([.github/workflows/ci.yml](.github/workflows/ci.yml)). It needs Node 22, pnpm 9 and Foundry. It needs no keys: the live checks against Blocky402 and Tachi Signet run only with `LIVE_X402=1` or `LIVE_TACHI=1`.

## Tests

- **Contracts:** every rule in the spec has a Foundry test; settlement and the auction also have fuzz and invariant tests. Keep every Tachi transaction under 1,000,000 gas (`test_Gas_*`).
- **TypeScript:** Vitest, with [fast-check](https://fast-check.dev) properties for anything that parses, clamps or moves value (codec round-trips, mandate limits, ledger classification).
- **UI:** check new screens at 360 px and 1440 px with no horizontal scroll, and keep animations to `transform` and `opacity`.

## Commits and pull requests

- Small commits, one change each, with a message that says what changed and why.
- The spec lives in [.kiro/specs/soft-landing](.kiro/specs/soft-landing). If a change alters behaviour, update `requirements.md` or `design.md` in the same pull request, and tick the task in `tasks.md` only when its tests pass.
- AI-assisted work is welcome and must be recorded: add the prompt to [docs/AI_USE.md](docs/AI_USE.md).

## Security

Do not open a public issue for a vulnerability. Report it privately to the repository owner (GitHub's "Report a vulnerability" button on the Security tab). [docs/SECURITY.md](docs/SECURITY.md) covers key custody, spending controls and known limitations. The contracts are unaudited.
