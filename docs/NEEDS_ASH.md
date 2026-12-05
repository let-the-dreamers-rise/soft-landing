# Needs Ash

## Agents run (tasks 12 and 15, branch kiro/agents)

No secrets were available in this worktree (no `.env`), so nothing was written on chain. Every on-chain step has a script, tests with fixtures or mocks, and these inputs missing. All are testnet: Hedera testnet and Sepolia, free faucets, no money.

1. **Hedera operator** in `.env`: `OPERATOR_ID`, `OPERATOR_KEY`, `EVM_PRIVATE_KEY` (Hedera Portal faucet). Then:
   - `pnpm -r build`
   - `pnpm --filter @soft-landing/services agents:setup` creates the Decision_Topic, the identity topic, the Agent_Ledger topic (if `LEDGER_TOPIC_ID` is empty), 5 agent accounts with 5 test HBAR each (25 HBAR total), `deployments/agents-testnet.json`, `deployments/project-accounts.json` and `.env.agents` (agent keys, gitignored).
   - From `contracts/`: `forge script script/DeployIdentity.s.sol --rpc-url hedera_testnet --broadcast`, then verify on HashScan (command in `docs/AGENTS.md`). Put the address in `IDENTITY_REGISTRY_ADDRESS`.
   - `pnpm --filter @soft-landing/services identity:register`.
2. **Anthropic**: `ANTHROPIC_API_KEY` (and optionally `ANTHROPIC_MODEL`). Without it the agents decide with the deterministic strategy and the Decision_Records say so.
3. **ENS on Sepolia**: a Sepolia wallet key in `SEPOLIA_PRIVATE_KEY` with Sepolia ETH from a faucet. Register the root name (for example `softlanding.eth`, set `ENS_ROOT`) once by hand on https://sepolia.app.ens.domains with that wallet. The ENSv2 ETH Registrar takes payment in ERC-20s, and Sepolia has MockUSDC/MockDAI for this. The ENS App sets the wallet's Permissioned Resolver on the name. Then run `pnpm --filter @soft-landing/services ens:fleet`.
4. **HBAR price for the ledger**: set `HBAR_USD_MICROS` (for example `50000` for $0.05). It converts HBAR costs to the ledger's micro-USD unit and is labelled an estimate.
5. **Web env on Vercel**: `NEXT_PUBLIC_LEDGER_TOPIC_ID`, `NEXT_PUBLIC_DECISION_TOPIC_ID`, `NEXT_PUBLIC_ENS_ROOT`, `NEXT_PUBLIC_IDENTITY_REGISTRY` (all public ids).
6. **Navigation**: `/agents` and `/crash` exist but no header link was added, because the header belongs to the UI run. Link them from the cockpit when merging.
7. **Wiring**: the services entry point (task 7.4, another run) should call `runRescuerRound()` from `services/src/agents/index.ts` on each Mayday and start `startDataDesk()`.
