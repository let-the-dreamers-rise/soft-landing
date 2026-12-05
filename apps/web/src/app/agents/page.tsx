import type { Metadata } from 'next';
import { AgentsBoard } from '@/components/agents/AgentsBoard';
import styles from './page.module.css';

export const metadata: Metadata = {
  title: 'Agents',
  description: 'Rescuer agents on Hedera testnet: ENS fleet, Agent_Ledger leaderboard, sealed decision audit and Fleet_Manager evolution.',
};

export default function AgentsPage() {
  return (
    <div className={`container ${styles.page}`}>
      <header className={styles.hero}>
        <p className="label">Agent economy · Hedera testnet + ENS Sepolia</p>
        <h1 className={styles.title}>
          Agents that earn, spend, explain themselves and get <span className={styles.accent}>replaced when they lose.</span>
        </h1>
        <p className={styles.sub}>
          Every number on this page is read live from public ledgers: revenue and costs from HCS, decisions sealed with drand,
          names and identities from ENS and ERC-8004. Prices inside the decisions come from the simulated test feed.
        </p>
      </header>
      <AgentsBoard />
    </div>
  );
}
