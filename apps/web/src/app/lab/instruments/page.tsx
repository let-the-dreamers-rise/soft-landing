import type { Metadata } from 'next';
import { HeroSequenceLab } from './HeroSequenceLab';

export const metadata: Metadata = {
  title: 'Instrument lab (demo data)',
  description: 'Design preview of the Soft Landing cockpit instruments on demo data.',
  robots: { index: false, follow: false },
};

export default function InstrumentLabPage() {
  return <HeroSequenceLab />;
}
