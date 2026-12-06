'use client';

import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId } from 'react';
import styles from './SiteHeader.module.css';

/** Primary routes. Home holds the live cockpit; the rest are the evidence pages judges look for. */
export const NAV_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/agents', label: 'Agents' },
  { href: '/crash', label: 'Dec 3 crash' },
  { href: '/replay', label: 'Replay' },
  { href: '/tachi', label: 'Tachi vault' },
  { href: '/judge', label: 'Judge' },
] as const;

/** Glass pill group; the active pill glides between links (a shared layout animation). */
export function SiteNav({ className }: { className?: string }) {
  const path = usePathname() ?? '/';
  const reduce = useReducedMotion();
  const group = useId();
  return (
    <nav aria-label="Primary" className={`${styles.nav} ${className ?? ''}`}>
      <LayoutGroup id={group}>
        <ul className={styles.navList}>
          {NAV_LINKS.map((l) => {
            const current = l.href === '/' ? path === '/' : path === l.href || path.startsWith(`${l.href}/`);
            return (
              <li key={l.href} className={styles.navItem}>
                <Link href={l.href} className={styles.navLink} aria-current={current ? 'page' : undefined}>
                  {current ? (
                    <motion.span
                      layoutId="nav-active"
                      className={styles.navActive}
                      aria-hidden="true"
                      transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 40, mass: 0.8 }}
                    />
                  ) : null}
                  <span className={styles.navText}>{l.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </LayoutGroup>
    </nav>
  );
}
