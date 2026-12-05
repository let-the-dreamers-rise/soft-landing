import type { Metadata } from 'next';
import { TachiVaultPanel } from '@/components/tachi/TachiVaultPanel';

export const metadata: Metadata = {
  title: 'Guarded rescue vault on Tachi',
  description:
    'A Vault_Agent manages test tBTC on Tachi Bitcoin Signet only within the limits the RescueVault contract enforces: one allowed and one rejected action, with Tachiscan links.',
};

export default function TachiVaultPage() {
  return (
    <div className="container" style={{ paddingBlock: 'var(--section-gap)' }}>
      <TachiVaultPanel />
    </div>
  );
}
