# SPIKE results (task 1.2)

Run on 2026-12-06 with `pnpm --filter @soft-landing/services spike` (`services/src/spike.ts`). Nothing below is faked.

| Check | Result |
| --- | --- |
| hashio JSON-RPC (`https://testnet.hashio.io/api`) | ok. `eth_chainId` returned `0x128` (296). A plain GET times out; JSON-RPC POST works. |
| drand quicknet tlock round-trip (tlock-js) | ok. Sealed a 130-byte payload to a round about 6 s ahead (436-char ciphertext) and decrypted it after the round published. Also covered offline by `packages/core/test/seal.test.ts`. |
| Pyth on Hedera testnet, free | blocked: Hermes (`hermes.pyth.network`) answers HTTP 401 without an API key. Decision: use `SimulatedFeed` with the labelled crash-simulation mode (task 2.3 stays unbuilt). |
| HCS create topic, submit, mirror read-back | blocked: missing `OPERATOR_ID` / `OPERATOR_KEY` in `.env`. The code path is built and unit-tested (`packages/core/src/hcs.ts`). The mirror node host `testnet.mirrornode.hedera.com` is reachable (HTTP 200). |
| Foundry deploy on chain 296 | blocked: missing `EVM_PRIVATE_KEY` in `.env`. `contracts/script/Deploy.s.sol` is tested locally (`forge test`). |

## Deploy script dry run against hashio

`forge script script/Deploy.s.sol:Deploy --rpc-url https://testnet.hashio.io/api` (no `--broadcast`, throwaway key) completed the simulation on chain 296: six contracts, about 9.2 M gas, an estimated maximum of 35.7 HBAR at the relay's 1,940 gwei base fee. That fits in one day of the Hedera Portal faucet (100 HBAR). Nothing was broadcast.

## Local end-to-end

`pnpm e2e:local` deploys the same contracts to anvil started with `--chain-id 296` and runs the Watcher, the agents and the Settler with real drand quicknet sealing. Latest run (2026-12-06, after the agents merge): 3 sealed rescue bids, 3 reveals after the beacon, winner undercutter at 29 bps, HF back to 1.200 after `accept` by the Agent_Delegate. `pnpm e2e:local --liquidation` (gap-down price update): 2 liquidator bids at 600 and 200 bps, settled at 200 bps with a Borrower_Refund of 0.0668 tBTC paid in the settlement transaction. These are local runs, not testnet results.

Re-run the spike after filling `.env`; it will then print the HashScan links to paste here.
