'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from './SiteHeader.module.css';

/** Primary routes. The cockpit is home; the rest are the evidence pages judges look for. */
export const NAV_LINKS = [
  { href: '/', label: 'Cockpit' },
  { href: '/agents', label: 'Agents' },
  { href: '/crash', label: 'Dec 3 crash' },
  { href: '/replay', label: 'Replay' },
  { href: '/tachi', label: 'Tachi vault' },
] as const;

export function SiteNav({ className }: { className?: string }) {
  const path = usePathname() ?? '/';
  return (
    <nav aria-label="Primary" className={`${styles.nav} ${className ?? ''}`}>
      <ul className={styles.navList}>
        {NAV_LINKS.map((l) => {
          const current = l.href === '/' ? path === '/' : path === l.href || path.startsWith(`${l.href}/`);
          return (
            <li key={l.href}>
              <Link href={l.href} className={styles.navLink} aria-current={current ? 'page' : undefined}>
                {l.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
