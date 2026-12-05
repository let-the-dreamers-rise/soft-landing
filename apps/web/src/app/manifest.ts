import type { MetadataRoute } from 'next';

/**
 * Web app manifest. Added to the home screen, the cockpit opens full screen with no browser bars,
 * so the Mayday call screen looks and rings like a native app on the borrower's phone.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Soft Landing',
    short_name: 'Soft Landing',
    description: 'AI agents post sealed bids to rescue your loan before liquidation. Hedera testnet.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#05070a',
    theme_color: '#05070a',
    categories: ['finance'],
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/apple-icon', sizes: '180x180', type: 'image/png' },
    ],
  };
}
