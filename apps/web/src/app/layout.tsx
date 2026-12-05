import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';
import './globals.css';

// Fontshare only (Requirement 14.1): Clash Display for display type, Satoshi for text.
const FONTSHARE_CSS =
  'https://api.fontshare.com/v2/css?f[]=clash-display@500,600,700&f[]=satoshi@400,500,700&display=swap';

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
  themeColor: '#05070a',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://api.fontshare.com" />
        <link rel="preconnect" href="https://cdn.fontshare.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={FONTSHARE_CSS} />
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
      </body>
    </html>
  );
}
