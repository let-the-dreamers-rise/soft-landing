/**
 * Opt-in live check against Tachi Bitcoin Signet: `LIVE_TACHI=1 pnpm --filter @soft-landing/services test`.
 * Read-only: it simulates the real VaultToken and RescueVault deploys with `evmCall` (no transaction, no sats)
 * and checks both fit under Tachi's 1,000,000 gas cap. Needs `forge build` output in contracts/out.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TachiClient, MAX_GAS_PER_EVM_CALL } from '@tachibtc/tachi-sdk-ts';
import { TACHI_SIGNET_RPC_URL, tachiKey } from './tachiExec.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const bytecode = async (name: string) =>
  (JSON.parse(await readFile(path.join(repo, 'contracts/out', `${name}.sol`, `${name}.json`), 'utf8')) as { bytecode: { object: string } }).bytecode.object;

describe.skipIf(!process.env['LIVE_TACHI'])('live Tachi Signet (read-only)', () => {
  it('is up, and both deploys simulate under 1,000,000 gas', async () => {
    const client = new TachiClient({ baseUrl: TACHI_SIGNET_RPC_URL });
    expect((await client.getHealth()).status).toBe('ok');
    const me = tachiKey('33'.repeat(32));
    const nonce = await client.getEvmNonce(me.pubKey);
    expect(typeof nonce).toBe('bigint');

    const token = await client.evmCall({ from: me.address, data: await bytecode('VaultToken') });
    expect(token.status).toBe(1);
    expect(BigInt(token.gas_used) < MAX_GAS_PER_EVM_CALL).toBe(true);

    const vaultInit = (await bytecode('RescueVault')) + '00'.repeat(12) + '11'.repeat(20);
    const vault = await client.evmCall({ from: me.address, data: vaultInit });
    expect(vault.status).toBe(1);
    expect(BigInt(vault.gas_used) < MAX_GAS_PER_EVM_CALL).toBe(true);
    console.log(`Tachi Signet simulated gas: VaultToken ${token.gas_used}, RescueVault ${vault.gas_used}`);
  }, 60_000);
});
