import type { Metadata } from 'next';
import { OwnWalletPanel } from '@/components/judge/OwnWalletPanel';

export const metadata: Metadata = {
  title: 'Use my own wallet',
  description:
    'Judge mode with your own Hedera testnet wallet: claim test tBTC, open a loan as the borrower, and crash it in a labelled simulation.',
};

export default function OwnWalletJudgePage() {
  return (
    <div className="container" style={{ paddingBlock: 'var(--section-gap)' }}>
      <OwnWalletPanel />
    </div>
  );
}
