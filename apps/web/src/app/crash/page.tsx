import type { Metadata } from 'next';
import { CrashReplay } from '@/components/crash/CrashReplay';

export const metadata: Metadata = {
  title: 'Dec 3 crash replay',
  description: 'The Dec 3, 2026 DeFi liquidations, counted from public Morpho and Aave chain logs, with sources.',
};

export default function CrashPage() {
  return (
    <div className="container" style={{ paddingBlock: 'var(--space-8) var(--section-gap)' }}>
      <CrashReplay />
    </div>
  );
}
