import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app/AppShell';

export const metadata: Metadata = {
  title: { default: 'App', template: '%s · Soft Landing app' },
  description: 'Borrow against test tBTC on Hedera testnet, set how your loan should be rescued, and watch AI agents bid to save it.',
};

export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
