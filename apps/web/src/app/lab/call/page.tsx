import type { Metadata } from 'next';
import { CallLab } from './CallLab';

export const metadata: Metadata = {
  title: 'Call lab',
  description: 'Design preview of the Soft Landing incoming call and voice agent, on demo data.',
  robots: { index: false, follow: false },
};

export default function CallLabPage() {
  return <CallLab />;
}
