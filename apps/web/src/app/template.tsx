import type { ReactNode } from 'react';
import { PageTransition } from '@/components/PageTransition';

/** Templates remount on every navigation, so each route change plays its enter and exit transition. */
export default function Template({ children }: { children: ReactNode }) {
  return <PageTransition>{children}</PageTransition>;
}
