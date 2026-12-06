import localFont from 'next/font/local';

/*
 * Fontshare families, self-hosted (see fonts/README.md for licences).
 * next/font generates metric-matched fallbacks, so swapping in the web font causes no layout shift.
 */
export const display = localFont({
  src: './fonts/ClashGrotesk-Variable.woff2',
  weight: '200 700',
  variable: '--font-display-face',
  display: 'swap',
  preload: true,
});

export const text = localFont({
  src: './fonts/Satoshi-Variable.woff2',
  weight: '300 900',
  variable: '--font-text-face',
  display: 'swap',
  preload: true,
});

export const mono = localFont({
  src: './fonts/JetBrainsMono-Variable.woff2',
  weight: '100 800',
  variable: '--font-mono-face',
  display: 'swap',
  preload: true,
});

export const accent = localFont({
  src: './fonts/Zodiak-Italic.woff2',
  weight: '400',
  style: 'italic',
  variable: '--font-accent-face',
  display: 'swap',
  preload: false,
});

export const fontVariables = [display.variable, text.variable, mono.variable, accent.variable].join(' ');
