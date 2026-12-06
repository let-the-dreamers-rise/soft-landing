'use client';

import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { addressUrl } from '@/lib/app/config';
import { fmt, fmtHbar, short } from '@/lib/app/data';
import { AppDataProvider, useAppData } from '@/lib/app/store';
import { AppWalletProvider, useAppWallet } from '@/lib/app/wallet';
import s from './app.module.css';

const ICONS: Record<string, string> = {
  overview: 'M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  borrow: 'M12 3v18M5 10l7-7 7 7',
  loans: 'M4 6h16M4 12h16M4 18h10',
  rescues: 'M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z',
  agents: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  activity: 'M3 12h4l3 8 4-16 3 8h4',
  wallet: 'M3 7h18v12H3zM16 13h2M3 7l3-3h12',
};

const LINKS = [
  { href: '/app', label: 'Overview', icon: 'overview' },
  { href: '/app/borrow', label: 'Borrow', icon: 'borrow' },
  { href: '/app/loans', label: 'My loans', icon: 'loans' },
  { href: '/app/rescues', label: 'Live rescues', icon: 'rescues' },
  { href: '/app/agents', label: 'Agents', icon: 'agents' },
  { href: '/app/activity', label: 'Activity', icon: 'activity' },
  { href: '/app/wallet', label: 'Wallet', icon: 'wallet' },
] as const;

function Icon({ name }: { name: string }) {
  return (
    <svg className={s.sideIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

function SideNav() {
  const path = usePathname() ?? '/app';
  const reduce = useReducedMotion();
  const { rescuing } = useAppData();
  return (
    <nav aria-label="App" className={`glass ${s.sideNav}`}>
      <LayoutGroup id="app-nav">
        {LINKS.map((l) => {
          const current = l.href === '/app' ? path === '/app' : path === l.href || path.startsWith(`${l.href}/`);
          return (
            <Link key={l.href} href={l.href} className={s.sideLink} aria-current={current ? 'page' : undefined}>
              {current ? <motion.span layoutId="app-nav-active" className={s.sideActive} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 42 }} /> : null}
              <Icon name={l.icon} />
              {l.label}
              {l.href === '/app/loans' && rescuing.length ? <span className={s.sideBadge}>{rescuing.length}</span> : null}
            </Link>
          );
        })}
      </LayoutGroup>
    </nav>
  );
}

function SideWallet() {
  const { address, kind } = useAppWallet();
  const { balances } = useAppData();
  if (!address) {
    return (
      <div className={`glass ${s.sideWallet}`}>
        <span className="label">Wallet</span>
        <p className={s.muted}>Not connected</p>
        <Link href="/app" className={`btn ${s.btnSm}`} data-tone="safe">
          Get started
        </Link>
      </div>
    );
  }
  return (
    <div className={`glass ${s.sideWallet}`}>
      <span className="label">{kind === 'test' ? 'Test wallet' : 'Your wallet'}</span>
      <a className={s.link} href={addressUrl(address)} target="_blank" rel="noreferrer">
        {short(address)} ↗
      </a>
      <div className={s.rows}>
        <div className={s.row}>
          <span className={s.rowKey}>HBAR</span>
          <span className={s.rowVal}>{balances ? fmtHbar(balances.hbar) : '…'}</span>
        </div>
        <div className={s.row}>
          <span className={s.rowKey}>tBTC</span>
          <span className={s.rowVal}>{balances ? fmt(balances.tbtc, 4) : '…'}</span>
        </div>
        <div className={s.row}>
          <span className={s.rowKey}>tUSD</span>
          <span className={s.rowVal}>{balances ? fmt(balances.tusd, 0) : '…'}</span>
        </div>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <AppWalletProvider>
      <AppDataProvider>
        <div className={`container ${s.shell}`}>
          <aside className={s.side}>
            <SideNav />
            <SideWallet />
          </aside>
          <div className={s.main}>{children}</div>
        </div>
      </AppDataProvider>
    </AppWalletProvider>
  );
}
