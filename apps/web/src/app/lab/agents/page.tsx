import type { Metadata } from 'next';
import { SimulatedLabel } from '@/components/SimulatedLabel';
import { AgentsLab } from './AgentsLab';

export const metadata: Metadata = {
  title: 'Agents lab',
  description: 'Design preview of the agent economy views on fixture data.',
  robots: { index: false, follow: false },
};

export default function AgentsLabPage() {
  return (
    <div className="container" style={{ display: 'grid', gap: 'var(--space-6)', paddingBlock: 'var(--space-8)' }}>
      <p>
        <SimulatedLabel detail="Made-up data for design review. Nothing on this page is read from a chain.">Fixture data, not live</SimulatedLabel> This lab renders the /agents components with made-up ledger
        entries and decisions. The live page reads HCS, ENS and drand.
      </p>
      <AgentsLab />
    </div>
  );
}
