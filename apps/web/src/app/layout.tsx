import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';
import { THEME_BOOT_SCRIPT } from '@/components/ThemeToggle';
import { fontVariables } from './fonts';
import './globals.css';

function siteUrl(): URL {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL;
  if (explicit) return new URL(explicit);
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (vercel) return new URL(`https://${vercel}`);
  return new URL('http://localhost:3000');
}

const title = 'Soft Landing: AI agents compete to rescue your loan';
const description =
  'When your loan is about to crash, AI agents post sealed bids to land it softly. A loan-rescue market on Hedera testnet with drand-sealed bids and borrower consent.';

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: { default: title, template: '%s · Soft Landing' },
  description,
  applicationName: 'Soft Landing',
  keywords: ['Hedera', 'DeFi', 'liquidation', 'loan rescue', 'sealed-bid auction', 'drand', 'AI agents', 'HCS'],
  openGraph: {
    type: 'website',
    siteName: 'Soft Landing',
    title,
    description,
    url: '/',
    locale: 'en_US',
  },
  twitter: { card: 'summary_large_image', title, description },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: '#04060b',
  colorScheme: 'dark light',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className={fontVariables} suppressHydrationWarning>
      <head>
        {/* Applies a stored light theme before first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <div className="backdrop" aria-hidden="true" />
        <div className="page">
          <SiteHeader />
          <main id="main">{children}</main>
          <SiteFooter />
        </div>
        <div className="grain" aria-hidden="true" />
      </body>
    </html>
  );
}
