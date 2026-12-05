/**
 * Agent_Identity on Hedera testnet (Requirements 25.1, 25.2).
 *
 * Each agent gets two linked identifiers:
 *
 * 1. An ERC-8004 identity: a token in `AgentIdentityRegistry` (contracts/src) on chain 296, with the
 *    agent's Hedera account, ENS name and Rescue_Quote_API endpoint as on-chain metadata. The
 *    ENSIP-25 record on the agent's ENS name points to this entry.
 * 2. An HCS-14 UAID (`uaid:aid:...`), computed from the six canonical HCS-14 fields with SHA-384 and
 *    Base58, and posted with the same data as an `agent_identity` message to the identity topic.
 *
 * The UI links both on HashScan.
 */
import { createHash } from 'node:crypto';
import { parseAbi, toHex, type Address } from 'viem';
import { HASHSCAN_TESTNET, type AgentIdentityMessage } from '@soft-landing/core';
import type { AgentProfile } from './types.js';

export const IDENTITY_REGISTRY_ABI = parseAbi([
  'struct MetadataEntry { string metadataKey; bytes metadataValue; }',
  'function register(string agentURI, MetadataEntry[] metadata) returns (uint256 agentId)',
  'function setMetadata(uint256 agentId, string metadataKey, bytes metadataValue)',
  'function getMetadata(uint256 agentId, string metadataKey) view returns (bytes)',
  'function tokenURI(uint256 agentId) view returns (string)',
  'function ownerOf(uint256 agentId) view returns (address)',
  'function totalAgents() view returns (uint256)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
]);

// ---------------------------------------------------------------------------------------------
// HCS-14
// ---------------------------------------------------------------------------------------------

/** The six canonical HCS-14 fields. */
export type Hcs14AgentData = { registry: string; name: string; version: string; protocol: string; nativeId: string; skills: number[] };

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Bitcoin-alphabet Base58 (as HCS-14 specifies). */
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) {
    out = B58[Number(n % 58n)]! + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

/** HCS-14 canonical JSON: normalised strings, numerically sorted skills, lexicographically sorted keys. */
export function hcs14Canonical(data: Hcs14AgentData): string {
  for (const k of ['registry', 'name', 'version', 'protocol', 'nativeId'] as const) {
    if (typeof data[k] !== 'string' || data[k].trim() === '') throw new TypeError(`HCS-14 field ${k} is required`);
  }
  for (const s of data.skills) {
    if (!Number.isInteger(s) || s < 0 || (s >= 40 && s < 100)) throw new RangeError(`HCS-14 skill ${s} is out of range (0-39 or 100+)`);
  }
  const canonical: Record<string, unknown> = {
    name: data.name.trim(),
    nativeId: data.nativeId.trim(),
    protocol: data.protocol.toLowerCase().trim(),
    registry: data.registry.toLowerCase().trim(),
    skills: [...data.skills].sort((a, b) => a - b),
    version: data.version.trim(),
  };
  return JSON.stringify(canonical, Object.keys(canonical).sort());
}

/** `uaid:aid:{base58(sha384(canonical))};uid=..;registry=..;proto=..;nativeId=..;domain=..` (HCS-14 parameter order). */
export function hcs14Uaid(data: Hcs14AgentData, params: { uid: string; domain?: string }): string {
  const hash = createHash('sha384').update(hcs14Canonical(data), 'utf8').digest();
  const parts = [`uid=${params.uid || '0'}`, `registry=${data.registry.toLowerCase().trim()}`, `proto=${data.protocol.toLowerCase().trim()}`, `nativeId=${data.nativeId.trim()}`];
  if (params.domain) parts.push(`domain=${params.domain}`);
  return `uaid:aid:${base58(new Uint8Array(hash))};${parts.join(';')}`;
}

/** HCS-14 data for a Soft Landing agent. nativeId uses the `hedera:<network>:<account>` form. */
export function agentHcs14Data(agent: AgentProfile): Hcs14AgentData {
  return { registry: 'soft-landing', name: agent.ensName, version: '1', protocol: 'rest', nativeId: `hedera:testnet:${agent.accountId}`, skills: [] };
}

// ---------------------------------------------------------------------------------------------
// ERC-8004 registration
// ---------------------------------------------------------------------------------------------

/** The ERC-8004 registration file, inlined as a base64 data URI so it lives on chain. */
export function registrationFile(agent: AgentProfile, registry: Address, agentId?: bigint): Record<string, unknown> {
  const services: { name: string; endpoint: string }[] = [{ name: 'ENS', endpoint: agent.ensName }];
  if (agent.endpoint) services.push({ name: 'web', endpoint: agent.endpoint });
  return {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: agent.ensName,
    description: `Soft Landing ${agent.role} (${agent.strategy.id}): ${agent.strategy.description} Hedera testnet account ${agent.accountId}.`,
    image: '',
    services,
    registrations: agentId === undefined ? [] : [{ agentId: Number(agentId), agentRegistry: `eip155:296:${registry}` }],
    supportedTrust: [],
  };
}

export function dataUri(json: unknown): string {
  return `data:application/json;base64,${Buffer.from(JSON.stringify(json), 'utf8').toString('base64')}`;
}

/** On-chain metadata entries: account, ENS name, quote endpoint, UAID. */
export function identityMetadata(agent: AgentProfile, uaid: string): { metadataKey: string; metadataValue: `0x${string}` }[] {
  return [
    { metadataKey: 'hederaAccount', metadataValue: toHex(agent.accountId) },
    { metadataKey: 'ensName', metadataValue: toHex(agent.ensName) },
    { metadataKey: 'quoteEndpoint', metadataValue: toHex(agent.endpoint) },
    { metadataKey: 'uaid', metadataValue: toHex(uaid) },
  ];
}

/** The `agent_identity` HCS message for the identity topic. */
export function identityMessage(agent: AgentProfile, uaid: string): AgentIdentityMessage {
  return { type: 'agent_identity', v: 1, uaid, agent: agent.accountId, role: agent.role, ens: agent.ensName, endpoint: agent.endpoint };
}

/** HashScan link to the registry contract; the agent id is shown next to it (ERC-721 tokens on EVM contracts have no per-token HashScan page). */
export function identityHashscanUrl(registry: Address): string {
  return `${HASHSCAN_TESTNET}/contract/${registry}`;
}
