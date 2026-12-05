/**
 * ENS agent fleet on Sepolia ENSv2 (Requirements 20.1 to 20.9).
 *
 * Layout (ENSv2 "subnames as resolver records"): the project owns `<root>.eth` on Sepolia and points
 * it at its Permissioned Resolver. Every agent name, such as `undercutter.rescuers.<root>.eth`, is a
 * record bundle in that resolver; the Universal Resolver reaches it by wildcard resolution.
 *
 * Records per agent:
 * - `agent-context` (ENSIP-26): JSON describing the strategy, Hedera account, Agent_Ledger topic,
 *   Decision_Topic, Rescue_Quote_API endpoint and identity.
 * - `agent-endpoint[web]` (ENSIP-26): the Rescue_Quote_API endpoint, when the agent has one.
 * - `agent-registration[<ERC-7930 registry>][<agentId>]` = "1" (ENSIP-25): points to the agent's
 *   ERC-8004 Agent_Identity on Hedera testnet (chain 296).
 * - `payment-preference` (ENSIP-31, an ENSIP-24 data record): ERC-7930 entries for the asset and
 *   chain the agent accepts payment on.
 *
 * Discovery (Requirement 20.6): `rescuers.<root>.eth` and `liquidators.<root>.eth` carry an
 * `agent-fleet` text record listing the active labels. The Watcher and the Voice_Agent read that
 * list and then each agent's records; no agent list lives in config. If Sepolia fails, the last
 * good set is returned marked `cached` with its resolution time (Requirement 20.7).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  bytesToHex,
  concatHex,
  encodeFunctionData,
  getAddress,
  hexToBytes,
  isAddress,
  numberToHex,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { namehash, normalize, packetToBytes } from 'viem/ens';
import type { AgentProfile, AgentRole, StrategyParams } from './types.js';

export const SEPOLIA_CHAIN_ID = 11155111;
export const HEDERA_TESTNET_CHAIN_ID = 296;
/** ENSv2 Universal Resolver on Sepolia (docs.ens.domains/learn/deployments). */
export const SEPOLIA_UNIVERSAL_RESOLVER: Address = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';
/** Text record on `rescuers.<root>.eth` / `liquidators.<root>.eth` listing the active labels. */
export const FLEET_INDEX_KEY = 'agent-fleet';
export const AGENT_CONTEXT_KEY = 'agent-context';
export const PAYMENT_PREFERENCE_KEY = 'payment-preference';

const ROLE_PARENT: Record<AgentRole, string> = { rescuer: 'rescuers', liquidator: 'liquidators' };

// ---------------------------------------------------------------------------------------------
// ERC-7930 interoperable addresses and ENSIP-25 / ENSIP-31 records
// ---------------------------------------------------------------------------------------------

/**
 * ERC-7930 v1 interoperable address for an EVM chain (chain type 0x0000, eip155). With no address it
 * is a Chain Identifier, which ENSIP-31 uses for the chain's native asset.
 * Example from ENSIP-31: native ETH on chain 1 is `0x00010000010100`.
 */
export function erc7930(chainId: number, address?: Address): Hex {
  if (!Number.isSafeInteger(chainId) || chainId < 0) throw new RangeError('chainId must be a non-negative integer');
  const ref = chainId === 0 ? new Uint8Array() : hexToBytes(numberToHex(chainId));
  if (ref.length > 255) throw new RangeError('chain reference too long');
  const addr = address ? hexToBytes(getAddress(address)) : new Uint8Array();
  return concatHex(['0x0001', '0x0000', numberToHex(ref.length, { size: 1 }), bytesToHex(ref), numberToHex(addr.length, { size: 1 }), bytesToHex(addr)].filter((h) => h !== '0x') as Hex[]);
}

/** Parses an ERC-7930 v1 eip155 address. Returns null on any malformed input. */
export function parseErc7930(hex: Hex): { chainId: number; address: Address | null; length: number } | null {
  const b = hexToBytes(hex);
  if (b.length < 6 || b[0] !== 0x00 || b[1] !== 0x01 || b[2] !== 0x00 || b[3] !== 0x00) return null;
  const refLen = b[4]!;
  if (b.length < 5 + refLen + 1) return null;
  let chainId = 0;
  for (let i = 0; i < refLen; i++) chainId = chainId * 256 + b[5 + i]!;
  const addrLen = b[5 + refLen]!;
  const end = 6 + refLen + addrLen;
  if (b.length < end || (addrLen !== 0 && addrLen !== 20)) return null;
  const address = addrLen === 0 ? null : getAddress(bytesToHex(b.slice(6 + refLen, end)));
  return { chainId, address, length: end };
}

/** ENSIP-31 payment-preference value: entries concatenated without delimiters. */
export function paymentPreference(entries: readonly Hex[]): Hex {
  return entries.length === 0 ? '0x' : concatHex([...entries]);
}

/** Parses a payment-preference record. Per ENSIP-31, any malformed entry voids the whole record. */
export function parsePaymentPreference(hex: Hex): { chainId: number; asset: Address | 'native' }[] | null {
  const out: { chainId: number; asset: Address | 'native' }[] = [];
  let rest = hexToBytes(hex);
  while (rest.length > 0) {
    const p = parseErc7930(bytesToHex(rest));
    if (!p) return null;
    out.push({ chainId: p.chainId, asset: p.address ?? 'native' });
    rest = rest.slice(p.length);
  }
  return out;
}

/** ENSIP-25 key: `agent-registration[<ERC-7930 registry>][<agentId>]`. */
export function agentRegistrationKey(registry: Address, agentId: bigint | number | string, chainId = HEDERA_TESTNET_CHAIN_ID): string {
  const id = String(agentId);
  if (/[[\]]/.test(id) || id.length === 0) throw new TypeError('agentId must be non-empty and contain no brackets');
  return `agent-registration[${erc7930(chainId, registry)}][${id}]`;
}

// ---------------------------------------------------------------------------------------------
// Agent context
// ---------------------------------------------------------------------------------------------

/** The ENSIP-26 agent-context payload (JSON). */
export type AgentContext = {
  schema: 'soft-landing.agent-context.v1';
  name: string;
  role: AgentRole;
  strategy: StrategyParams;
  hederaAccount: string;
  evmAddress?: string;
  agentLedgerTopic: string;
  decisionTopic: string;
  quoteEndpoint: string;
  identity?: { registry: string; chainId: number; agentId: string; uaid?: string };
  payment: { asset: string; chain: string };
};

export type FleetLinks = {
  agentLedgerTopic: string;
  decisionTopic: string;
  identity?: { registry: Address; agentId: string; uaid?: string };
  /** Payment asset on Hedera testnet; omit for native HBAR. */
  paymentToken?: Address;
};

/** Every record one agent's name carries. */
export function agentRecords(agent: AgentProfile, links: FleetLinks): { texts: [string, string][]; data: [string, Hex][] } {
  const context: AgentContext = {
    schema: 'soft-landing.agent-context.v1',
    name: agent.ensName,
    role: agent.role,
    strategy: agent.strategy,
    hederaAccount: agent.accountId,
    ...(agent.evmAddress ? { evmAddress: agent.evmAddress } : {}),
    agentLedgerTopic: links.agentLedgerTopic,
    decisionTopic: links.decisionTopic,
    quoteEndpoint: agent.endpoint,
    ...(links.identity ? { identity: { registry: links.identity.registry, chainId: HEDERA_TESTNET_CHAIN_ID, agentId: links.identity.agentId, ...(links.identity.uaid ? { uaid: links.identity.uaid } : {}) } } : {}),
    payment: { asset: links.paymentToken ?? 'HBAR', chain: `eip155:${HEDERA_TESTNET_CHAIN_ID}` },
  };
  const texts: [string, string][] = [[AGENT_CONTEXT_KEY, JSON.stringify(context)]];
  if (agent.endpoint) texts.push(['agent-endpoint[web]', agent.endpoint]);
  if (links.identity) texts.push([agentRegistrationKey(links.identity.registry, links.identity.agentId), '1']);
  const data: [string, Hex][] = [[PAYMENT_PREFERENCE_KEY, paymentPreference([erc7930(HEDERA_TESTNET_CHAIN_ID, links.paymentToken)])]];
  return { texts, data };
}

/** Parses an agent-context record back into a profile. Returns null if it is not ours or malformed. */
export function parseAgentContext(text: string | null | undefined, expectedName: string): (AgentProfile & { context: AgentContext }) | null {
  if (!text) return null;
  let c: AgentContext;
  try {
    c = JSON.parse(text) as AgentContext;
  } catch {
    return null;
  }
  if (c?.schema !== 'soft-landing.agent-context.v1' || c.name !== expectedName) return null;
  if (typeof c.hederaAccount !== 'string' || !/^\d+\.\d+\.\d+$/.test(c.hederaAccount)) return null;
  if (c.role !== 'rescuer' && c.role !== 'liquidator') return null;
  if (typeof c.strategy?.id !== 'string' || typeof c.strategy.bounds?.minBps !== 'number') return null;
  const label = expectedName.split('.')[0]!;
  return {
    name: label,
    role: c.role,
    accountId: c.hederaAccount,
    ...(c.evmAddress && isAddress(c.evmAddress) ? { evmAddress: c.evmAddress } : {}),
    ensName: expectedName,
    strategy: c.strategy,
    endpoint: typeof c.quoteEndpoint === 'string' ? c.quoteEndpoint : '',
    context: c,
  };
}

/** Full ENS name for an agent label. */
export function agentName(label: string, role: AgentRole, root: string): string {
  return normalize(`${label}.${ROLE_PARENT[role]}.${root}`);
}

/** The subtree parent that holds the fleet index. */
export function fleetParent(role: AgentRole, root: string): string {
  return normalize(`${ROLE_PARENT[role]}.${root}`);
}

/** Parses an `agent-fleet` index value. Labels must be valid single DNS labels. */
export function parseFleetIndex(value: string | null | undefined): string[] {
  if (!value) return [];
  const labels = value.split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9-]{1,63}$/.test(s));
  return [...new Set(labels)];
}

// ---------------------------------------------------------------------------------------------
// Discovery with a cache (Requirements 20.6, 20.7)
// ---------------------------------------------------------------------------------------------

/** The reads discovery needs. viem's public client satisfies it (`getEnsText`). */
export type EnsReader = { getEnsText(args: { name: string; key: string }): Promise<string | null> };

export type FleetSnapshot = {
  agents: (AgentProfile & { context: AgentContext })[];
  /** ISO time of the successful resolution these agents came from. */
  resolvedAt: string;
  /** True when Sepolia failed and this is the last good set: the UI labels it "Cached ENS data". */
  cached: boolean;
  error?: string;
};

/** Resolves the active agents of one role from Sepolia. Throws on any resolution failure. */
export async function resolveFleet(reader: EnsReader, root: string, role: AgentRole): Promise<FleetSnapshot['agents']> {
  const labels = parseFleetIndex(await reader.getEnsText({ name: fleetParent(role, root), key: FLEET_INDEX_KEY }));
  const agents = await Promise.all(
    labels.map(async (label) => {
      const name = agentName(label, role, root);
      return parseAgentContext(await reader.getEnsText({ name, key: AGENT_CONTEXT_KEY }), name);
    }),
  );
  return agents.filter((a): a is NonNullable<typeof a> => a !== null && a.role === role);
}

/** Keeps the last good resolution, on disk, so a restart during a Sepolia outage still has a set. */
export class FleetDirectory {
  private last: Omit<FleetSnapshot, 'cached' | 'error'> | null = null;
  constructor(
    private readonly reader: EnsReader,
    private readonly root: string,
    private readonly role: AgentRole,
    private readonly cacheFile?: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (cacheFile) {
      try {
        this.last = JSON.parse(readFileSync(cacheFile, 'utf8')) as Omit<FleetSnapshot, 'cached' | 'error'>;
      } catch {
        this.last = null;
      }
    }
  }

  async get(): Promise<FleetSnapshot> {
    try {
      const agents = await resolveFleet(this.reader, this.root, this.role);
      this.last = { agents, resolvedAt: this.now().toISOString() };
      if (this.cacheFile) {
        mkdirSync(dirname(this.cacheFile), { recursive: true });
        writeFileSync(this.cacheFile, JSON.stringify(this.last));
      }
      return { ...this.last, cached: false };
    } catch (e) {
      const error = (e as Error).message;
      if (this.last) return { ...this.last, cached: true, error };
      return { agents: [], resolvedAt: '', cached: true, error };
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Writes on Sepolia (Permissioned Resolver, ENSv2)
// ---------------------------------------------------------------------------------------------

/** The Permissioned Resolver setters we call (docs.ens.domains/ensv2/permissioned-resolver). */
export const PERMISSIONED_RESOLVER_ABI = parseAbi([
  'function setText(bytes name, string key, string value)',
  'function setData(bytes name, string key, bytes value)',
  'function linkToRecord(bytes sourceName, uint256 recordId)',
  'function multicall(bytes[] calls) returns (bytes[])',
]);

/** DNS-encoded name, as the ENSv2 setters take it. */
export function dnsEncode(name: string): Hex {
  return toHex(packetToBytes(normalize(name)));
}

/** Encodes all of an agent's record writes as resolver multicall entries. */
export function agentRecordCalls(agent: AgentProfile, links: FleetLinks): Hex[] {
  const name = dnsEncode(agent.ensName);
  const { texts, data } = agentRecords(agent, links);
  return [
    ...texts.map(([key, value]) => encodeFunctionData({ abi: PERMISSIONED_RESOLVER_ABI, functionName: 'setText', args: [name, key, value] })),
    ...data.map(([key, value]) => encodeFunctionData({ abi: PERMISSIONED_RESOLVER_ABI, functionName: 'setData', args: [name, key, value] })),
  ];
}

/** Calls that update a fleet index to `labels`. */
export function fleetIndexCall(role: AgentRole, root: string, labels: readonly string[]): Hex {
  return encodeFunctionData({ abi: PERMISSIONED_RESOLVER_ABI, functionName: 'setText', args: [dnsEncode(fleetParent(role, root)), FLEET_INDEX_KEY, labels.join(',')] });
}

/** Unlinks a pruned name from its record bundle so it stops resolving, as ENSv2 documents for resetting a name. */
export function unlinkCall(name: string): Hex {
  return encodeFunctionData({ abi: PERMISSIONED_RESOLVER_ABI, functionName: 'linkToRecord', args: [dnsEncode(name), 0n] });
}

/** Sends one resolver multicall and returns its Sepolia tx hash. */
export type ResolverSender = (calls: Hex[]) => Promise<{ txHash: string }>;

/** A {@link import('./fleet.js').FleetRegistry} backed by the Sepolia Permissioned Resolver. */
export class SepoliaFleetRegistry {
  constructor(
    private readonly send: ResolverSender,
    private readonly root: string,
    private readonly links: FleetLinks,
    /** Current active labels per role; updated on every add and remove. */
    private readonly active: Record<AgentRole, string[]>,
  ) {}

  async add(agent: AgentProfile): Promise<{ txHash: string }> {
    const labels = [...this.active[agent.role].filter((l) => l !== agent.name), agent.name];
    const r = await this.send([...agentRecordCalls(agent, this.links), fleetIndexCall(agent.role, this.root, labels)]);
    this.active[agent.role] = labels;
    return r;
  }

  async remove(agent: AgentProfile): Promise<{ txHash: string }> {
    const labels = this.active[agent.role].filter((l) => l !== agent.name);
    const r = await this.send([fleetIndexCall(agent.role, this.root, labels), unlinkCall(agent.ensName)]);
    this.active[agent.role] = labels;
    return r;
  }
}

/** Namehash helper re-exported for scripts and the UI. */
export { namehash };
