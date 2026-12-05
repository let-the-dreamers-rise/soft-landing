import { describe, expect, it } from 'vitest';
import { DEFAULT_STRATEGIES, type AgentProfile, type FleetSnapshot } from '@soft-landing/core';
import { privateKeyToAccount } from 'viem/accounts';
import { LIQUIDATOR_STRATEGY_PARAMS } from '../src/agents/profiles.js';
import { agentKeyVar, loadConfig, selectActiveAgents } from '../src/config.js';

const A = '0x' + '11'.repeat(20);
const deployments = JSON.stringify({ chainId: 296, contracts: { tBTC: A, tUSD: A, SimulatedFeed: A, LendingPool: A, TestTokenFaucet: A } });
const key = (i: number) => `0x${i.toString(16).padStart(64, '0')}`;
const params = [...DEFAULT_STRATEGIES.map((s) => ['rescuer', s] as const), ...LIQUIDATOR_STRATEGY_PARAMS.map((s) => ['liquidator', s] as const)];
const profiles: AgentProfile[] = params.map(([role, strategy], i) => ({
  name: strategy.id,
  role,
  accountId: `0.0.${5001 + i}`,
  evmAddress: privateKeyToAccount(key(i + 1) as `0x${string}`).address,
  ensName: `${strategy.id}.${role}s.softlanding.eth`,
  strategy,
  endpoint: '',
}));
const agentsFile = JSON.stringify({ topics: { decision: '0.0.900', ledger: '0.0.901' }, desks: { inference: '0.0.7002', data: '0.0.7003' }, agents: profiles });
const files = (extra: Record<string, string> = {}) => (p: string) => {
  if (p.endsWith('agents-testnet.json')) return agentsFile;
  if (p.endsWith('testnet.json')) return deployments;
  if (extra[p]) return extra[p]!;
  throw new Error(`ENOENT ${p}`);
};
const full: Record<string, string> = { BID_TOPIC_ID: '0.0.5005', OPERATOR_ID: '0.0.1000', OPERATOR_KEY: '302e...', EVM_PRIVATE_KEY: key(99) };
profiles.forEach((p, i) => (full[agentKeyVar(p.name)] = key(i + 1)));

describe('loadConfig', () => {
  it('loads every agent from the setup file with its own key and checks the EVM alias', () => {
    const r = loadConfig(full, files());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.agents.map((a) => a.name)).toEqual(profiles.map((p) => p.name));
    expect(new Set(r.config.agents.map((a) => a.address)).size).toBe(5);
    expect(r.config.economy).toBeNull();
    expect(r.config.economyMissing).toEqual(['HBAR_USD_MICROS']);
  });
  it('turns the economy on with topics from the setup file and HBAR_USD_MICROS', () => {
    const r = loadConfig({ ...full, HBAR_USD_MICROS: '170000' }, files());
    expect(r.ok && r.config.economy).toMatchObject({ ledgerTopicId: '0.0.901', decisionTopicId: '0.0.900', inferenceDesk: '0.0.7002', hbarUsdMicros: 170_000n });
  });
  it('takes the Bid_Topic from the setup file when BID_TOPIC_ID is unset', () => {
    const withBid = JSON.stringify({ ...JSON.parse(agentsFile), topics: { bid: '0.0.777' } });
    const r = loadConfig({ ...full, BID_TOPIC_ID: '' }, (p) => (p.endsWith('agents-testnet.json') ? withBid : files()(p)));
    expect(r.ok && r.config.bidTopicId).toBe('0.0.777');
  });
  it('lists every missing secret instead of crashing', () => {
    const r = loadConfig({}, files());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.missing).toEqual(expect.arrayContaining(['OPERATOR_ID', 'OPERATOR_KEY', 'EVM_PRIVATE_KEY', 'BID_TOPIC_ID', 'AGENT_KEY_UNDERCUTTER', 'AGENT_KEY_QUICK_CLOSE']));
  });
  it('rejects a missing setup file and a key that does not match the agent', () => {
    const noFile = loadConfig(full, (p) => (p.endsWith('testnet.json') && !p.endsWith('agents-testnet.json') ? deployments : (() => { throw new Error('ENOENT'); })()));
    expect(!noFile.ok && noFile.errors.join(' ')).toMatch(/agents:setup/);
    const wrong = loadConfig({ ...full, AGENT_KEY_PATIENT: key(1) }, files());
    expect(!wrong.ok && wrong.errors.join(' ')).toMatch(/does not match patient/);
  });
});

describe('selectActiveAgents (ENS discovery, Requirements 20.6, 20.7)', () => {
  const r = loadConfig(full, files());
  if (!r.ok) throw new Error('fixture');
  const configured = r.config.agents;
  const snap = (agents: AgentProfile[], cached = false): FleetSnapshot => ({ agents: agents.map((a) => ({ ...a, context: {} as never })), resolvedAt: '2026-12-06T00:00:00Z', cached, ...(cached ? { error: 'sepolia down' } : {}) });

  it('runs only agents the ENS fleet lists, reports unknown names as external, and takes the strategy from ENS', () => {
    const mutated = { ...profiles[1]!, strategy: { ...profiles[1]!.strategy, baseBps: 77 } };
    const other = { ...profiles[0]!, name: 'stranger', ensName: 'stranger.rescuers.softlanding.eth', accountId: '0.0.9999' };
    const s = selectActiveAgents(configured, { rescuer: snap([mutated, profiles[2]!, other]), liquidator: snap([profiles[3]!]) });
    expect(s.source).toBe('ens');
    expect(s.agents.map((a) => a.name)).toEqual(['patient', 'volatility-hunter', 'deep-discount']);
    expect(s.agents[0]!.profile.strategy.baseBps).toBe(77);
    expect(s.external).toEqual(['stranger.rescuers.softlanding.eth']);
  });
  it('labels a fallback to the last resolved set as cached', () => {
    const s = selectActiveAgents(configured, { rescuer: snap(profiles.slice(0, 3), true), liquidator: snap([], false) });
    expect(s.source).toBe('ens-cached');
    expect(s.note).toMatch(/^Cached ENS data/);
  });
  it('without ENS runs the setup file and says so', () => {
    const s = selectActiveAgents(configured, null);
    expect(s.source).toBe('agents-file');
    expect(s.agents).toHaveLength(5);
  });
});
