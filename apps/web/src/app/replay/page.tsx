import type { Metadata } from 'next';
import { ReplayPlayer } from '@/components/cockpit/ReplayPlayer';

export const metadata: Metadata = {
  title: 'Recorded replay',
  description: 'A recorded judge-mode rescue on Hedera testnet, played back with the live instruments.',
};

export default function ReplayPage() {
  return (
    <div className="container" style={{ paddingTop: 'clamp(2rem, 1rem + 3vw, 4rem)', paddingBottom: 'var(--space-8)' }}>
      <ReplayPlayer />
    </div>
  );
}
