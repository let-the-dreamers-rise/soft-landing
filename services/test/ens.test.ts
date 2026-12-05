import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { decodeFunctionData, type Address, type Hex } from 'viem';
import {
  agentName,
  agentRecordCalls,
  agentRecords,
  agentRegistrationKey,
  erc7930,
  FleetDirectory,
  fleetParent,
  parseAgentContext,
  parseErc7930,
  parsePaymentPreference,
  paymentPreference,
  PERMISSIONED_RESOLVER_ABI,
  SepoliaFleetRegistry,
  type EnsReader,
} from '../src/agents/ens.js';
import { DEFAULT_STRATEGIES, type AgentProfile } from '../src/agents/types.js';

const ROOT = 'softlanding.eth';
const REGISTRY: Address = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
const links = { agentLedgerTopic: '0.0.111', decisionTopic: '0.0.222', identity: { registry: REGISTRY, agentId: '3', uaid: 'uaid:aid:x;uid=3' } };
const agent: AgentProfile = {
  name: 'undercutter', role: 'rescuer', accountId: '0.0.5001', ensName: agentName('undercutter', 'rescuer', ROOT),
  strategy: DEFAULT_STRATEGIES[0]!, endpoint: 'https://svc.example/quote/undercutter',
};

describe('ERC-7930 and ENSIP-31 (Requirement 20.4)', () => {
  it('matches the ENSIP-31 examples', () => {
    expect(erc7930(1)).toBe('0x00010000010100');
    expect(erc7930(8453, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913').toLowerCase()).toBe('0x0001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda02913');
    expect(erc7930(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48').toLowerCase()).toBe('0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48');
    const record = paymentPreference([erc7930(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'), erc7930(8453, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'), erc7930(1)]);
    expect((record.length - 2) / 2).toBe(62);
  });
  it('round-trips any list of entries', () => {
    const entry = fc.record({ chainId: fc.integer({ min: 1, max: 2 ** 40 }), addr: fc.option(fc.uint8Array({ minLength: 20, maxLength: 20 }), { nil: undefined }) });
    fc.assert(fc.property(fc.array(entry, { maxLength: 5 }), (entries) => {
      const hex = paymentPreference(entries.map((e) => erc7930(e.chainId, e.addr ? (`0x${Buffer.from(e.addr).toString('hex')}` as Address) : undefined)));
      const parsed = parsePaymentPreference(hex)!;
      expect(parsed.map((p) => p.chainId)).toEqual(entries.map((e) => e.chainId));
    }));
  });
  it('voids a record with a malformed entry', () => {
    expect(parsePaymentPreference(`${erc7930(296)}ff` as Hex)).toBeNull();
    expect(parseErc7930('0x0002000001010100')).toBeNull();
  });
});

describe('agent records (Requirements 20.2, 20.3, 20.4)', () => {
  it('writes ENSIP-26 context, ENSIP-25 registration and ENSIP-31 payment preference', () => {
    const { texts, data } = agentRecords(agent, links);
    const keys = texts.map(([k]) => k);
    expect(keys).toContain('agent-context');
    expect(keys).toContain('agent-endpoint[web]');
    expect(keys).toContain(agentRegistrationKey(REGISTRY, '3'));
    expect(agentRegistrationKey(REGISTRY, 3).toLowerCase()).toBe('agent-registration[0x00010000020128148004a169fb4a3325136eb29fa0ceb6d2e539a432][3]');
    expect(data).toEqual([['payment-preference', '0x00010000020128' + '00']]);
    const ctx = JSON.parse(texts[0]![1]);
    expect(ctx).toMatchObject({ hederaAccount: '0.0.5001', agentLedgerTopic: '0.0.111', decisionTopic: '0.0.222', quoteEndpoint: agent.endpoint });
  });
  it('encodes resolver multicall entries with DNS-encoded names', () => {
    const calls = agentRecordCalls(agent, links);
    const first = decodeFunctionData({ abi: PERMISSIONED_RESOLVER_ABI, data: calls[0]! });
    expect(first.functionName).toBe('setText');
    expect(calls.length).toBe(4);
  });
  it('parses a context back, rejecting a mismatched name or bad account', () => {
    const text = agentRecords(agent, links).texts[0]![1];
    expect(parseAgentContext(text, agent.ensName)?.accountId).toBe('0.0.5001');
    expect(parseAgentContext(text, 'other.rescuers.softlanding.eth')).toBeNull();
    expect(parseAgentContext(text.replace('0.0.5001', 'nope'), agent.ensName)).toBeNull();
    expect(parseAgentContext('not json', agent.ensName)).toBeNull();
  });
});

/** A fake Sepolia: an in-memory text store that the registry writes and the directory reads. */
function fakeEns() {
  const store = new Map<string, string>();
  let down = false;
  const reader: EnsReader = {
    async getEnsText({ name, key }) {
      if (down) throw new Error('Sepolia RPC unreachable');
      return store.get(`${name}|${key}`) ?? null;
    },
  };
  const names = new Map<string, string>();
  const send = async (calls: Hex[]) => {
    for (const c of calls) {
      const d = decodeFunctionData({ abi: PERMISSIONED_RESOLVER_ABI, data: c });
      const nameHex = d.args[0] as Hex;
      const name = names.get(nameHex) ?? nameHex;
      if (d.functionName === 'setText') store.set(`${name}|${d.args[1]}`, d.args[2] as string);
      if (d.functionName === 'linkToRecord') for (const k of [...store.keys()]) if (k.startsWith(`${name}|`)) store.delete(k);
    }
    return { txHash: `0x${calls.length.toString(16).padStart(64, '0')}` };
  };
  return { reader, send, names, setDown: (v: boolean) => { down = v; } };
}

describe('ENS discovery (Requirements 20.6, 20.7)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sl-ens-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('discovers the fleet from ENS, follows prune and spawn, and falls back to cached data', async () => {
    const ens = fakeEns();
    const { dnsEncode } = await import('../src/agents/ens.js');
    const patient: AgentProfile = { ...agent, name: 'patient', accountId: '0.0.5002', ensName: agentName('patient', 'rescuer', ROOT), strategy: DEFAULT_STRATEGIES[1]! };
    for (const n of [agent.ensName, patient.ensName, fleetParent('rescuer', ROOT)]) ens.names.set(dnsEncode(n), n);
    const registry = new SepoliaFleetRegistry(ens.send, ROOT, links, { rescuer: [], liquidator: [] });
    await registry.add(agent);
    await registry.add(patient);

    let t = 0;
    const directory = new FleetDirectory(ens.reader, ROOT, 'rescuer', join(dir, 'fleet.json'), () => new Date(Date.UTC(2026, 11, 6, 0, 0, t++)));
    const first = await directory.get();
    expect(first.cached).toBe(false);
    expect(first.agents.map((a) => [a.name, a.accountId, a.endpoint])).toEqual([
      ['undercutter', '0.0.5001', agent.endpoint],
      ['patient', '0.0.5002', agent.endpoint],
    ]);

    await registry.remove(agent);
    expect((await directory.get()).agents.map((a) => a.name)).toEqual(['patient']);

    ens.setDown(true);
    const cached = await directory.get();
    expect(cached.cached).toBe(true);
    expect(cached.agents.map((a) => a.name)).toEqual(['patient']);
    expect(cached.resolvedAt).toBe('2026-12-06T00:00:01.000Z');

    // A fresh process during the outage reads the cache file.
    const restarted = await new FleetDirectory(ens.reader, ROOT, 'rescuer', join(dir, 'fleet.json')).get();
    expect(restarted).toMatchObject({ cached: true, resolvedAt: '2026-12-06T00:00:01.000Z' });
  });

  it('returns an empty cached set when nothing was ever resolved', async () => {
    const ens = fakeEns();
    ens.setDown(true);
    const snap = await new FleetDirectory(ens.reader, ROOT, 'rescuer').get();
    expect(snap).toMatchObject({ agents: [], cached: true });
  });
});
