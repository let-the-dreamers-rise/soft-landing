/**
 * Public on-chain proof the landing page and footer link to. Read from the committed deployment
 * records (deployments/*.json, written by the deploy scripts), so a link here always matches
 * what the README lists. Hedera testnet only.
 */
import agents from '../../../../deployments/agents-testnet.json';
import identity from '../../../../deployments/identity-testnet.json';
import testnet from '../../../../deployments/testnet.json';
import { HASHSCAN_TESTNET_URL } from './chain';

export interface ProofLink {
  /** What the link proves, in a few words. */
  label: string;
  /** Short id shown in mono (topic id or shortened address). */
  id: string;
  href: string;
  /** Which sponsor technology it shows. */
  tech: 'Hedera EVM' | 'Hedera HCS' | 'ERC-8004';
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const contract = (a: string) => `${HASHSCAN_TESTNET_URL}/contract/${a}`;
const topic = (t: string) => `${HASHSCAN_TESTNET_URL}/topic/${t}`;

export const PROOF_LINKS: ProofLink[] = [
  { label: 'Lending pool', id: short(testnet.contracts.LendingPool), href: contract(testnet.contracts.LendingPool), tech: 'Hedera EVM' },
  { label: 'Sealed bids', id: agents.topics.bid, href: topic(agents.topics.bid), tech: 'Hedera HCS' },
  { label: 'Agent decisions', id: agents.topics.decision, href: topic(agents.topics.decision), tech: 'Hedera HCS' },
  { label: 'Agent ledger', id: agents.topics.ledger, href: topic(agents.topics.ledger), tech: 'Hedera HCS' },
  {
    label: 'Agent identity registry',
    id: short(identity.AgentIdentityRegistry),
    href: contract(identity.AgentIdentityRegistry),
    tech: 'ERC-8004',
  },
  { label: 'Simulated price feed', id: short(testnet.contracts.SimulatedFeed), href: contract(testnet.contracts.SimulatedFeed), tech: 'Hedera EVM' },
];

/** Agents with their accounts, for the proof strip's agent count. */
export const AGENT_COUNT = agents.agents.length;

/** Source for every Dec 3 figure (Requirement 22.1). */
export const DEC3_SOURCE = 'https://blockster.com/sentora-defi-liquidations-171-million-cryptography-warning';
