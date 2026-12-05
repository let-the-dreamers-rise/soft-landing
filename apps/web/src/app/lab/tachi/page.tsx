import type { Metadata } from 'next';
import { TachiVaultPanel } from '@/components/tachi/TachiVaultPanel';
import { SimulatedLabel } from '@/components/SimulatedLabel';

export const metadata: Metadata = {
  title: 'Tachi vault lab',
  description: 'Design preview of the Tachi RescueVault panel on demo data.',
  robots: { index: false, follow: false },
};

const WAD = 10n ** 18n;
const A = '0x5b38da6a701c568545dcfcb03fcb875f56beddc4' as const;
const E = '0x8a1b9f3c5d7e2a4b6c8d0e1f2a3b4c5d6e7f8091' as const;
const S = '0x1f2e3d4c5b6a79880716253443526170f8e9dac1' as const;

// Demo data only: these addresses and hashes are not real Tachi Signet objects.
const preview = {
  config: { vault: '0xab8483f64d9c6d1ecf9b849ae677dd3315835cb2' as const, borrower: A, allowedTx: 'a1'.repeat(32), rejectedTx: 'b2'.repeat(32) },
  data: {
    mandate: { agent: '0x4b20993bc481177ec7e8f571cecae8a9e22c02db' as const, actions: ['top_up', 'rebalance'], perActionLimit: 2n * WAD, dailyLimit: 3n * WAD, destinations: [E, S] },
    balance: 8n * WAD,
    moved: 2n * WAD,
    allowed: { kind: 'allowed' as const, action: 'top_up', amount: 2n * WAD, destination: E, movedInWindow: 2n * WAD, gasUsed: 71_204 },
    rejected: { kind: 'rejected' as const, limit: 'per-action limit', detail: 'asked 1 wei more than the 2.0000 tBTC limit', gasUsed: 29_377 },
  },
};

export default function TachiLabPage() {
  return (
    <div className="container" style={{ paddingBlock: 'var(--section-gap)', display: 'grid', gap: 'var(--space-5)' }}>
      <div><SimulatedLabel detail="This lab page renders the vault panel on demo data. The live panel is at /tachi.">Demo data</SimulatedLabel></div>
      <TachiVaultPanel preview={preview} />
    </div>
  );
}
