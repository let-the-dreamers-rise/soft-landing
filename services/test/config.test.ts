import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const A = '0x' + '11'.repeat(20);
const deployments = JSON.stringify({ chainId: 296, contracts: { tBTC: A, tUSD: A, SimulatedFeed: A, LendingPool: A, TestTokenFaucet: A } });
const key = (i: number) => i.toString(16).padStart(64, '0');
const full: Record<string, string> = {
  BID_TOPIC_ID: '0.0.5005',
  OPERATOR_ID: '0.0.1000',
  OPERATOR_KEY: '302e...',
  EVM_PRIVATE_KEY: '0x' + key(9),
};
for (let i = 1; i <= 3; i++) Object.assign(full, { [`RESCUER_${i}_ACCOUNT_ID`]: `0.0.${1000 + i}`, [`RESCUER_${i}_KEY`]: key(i) });
for (let i = 1; i <= 2; i++) Object.assign(full, { [`LIQUIDATOR_${i}_ACCOUNT_ID`]: `0.0.${2000 + i}`, [`LIQUIDATOR_${i}_KEY`]: key(10 + i) });

describe('loadConfig', () => {
  it('builds five agents with distinct accounts and derived EVM addresses', () => {
    const r = loadConfig(full, () => deployments);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.agents.map((a) => a.name)).toEqual(['undercutter', 'fixed-margin', 'volatility-priced', 'steady-discount', 'depth-priced']);
    expect(new Set(r.config.agents.map((a) => a.address)).size).toBe(5);
    expect(r.config.rpcUrl).toBe('https://testnet.hashio.io/api');
  });
  it('lists every missing secret instead of crashing', () => {
    const r = loadConfig({}, () => deployments);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.missing).toEqual(
      expect.arrayContaining(['OPERATOR_ID', 'OPERATOR_KEY', 'EVM_PRIVATE_KEY', 'BID_TOPIC_ID', 'RESCUER_3_KEY', 'LIQUIDATOR_2_ACCOUNT_ID']),
    );
  });
  it('rejects a missing deployment file and shared agent keys', () => {
    const r = loadConfig({ ...full, RESCUER_2_KEY: key(1) }, () => {
      throw new Error('ENOENT');
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join(' ')).toMatch(/Deploy.s.sol/);
    expect(r.errors.join(' ')).toMatch(/own key/);
  });
});
