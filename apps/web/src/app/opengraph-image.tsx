import { ImageResponse } from 'next/og';

// The card a shared link shows (X, Discord, Telegram, the ETHGlobal showcase). Built at build time.
export const alt = 'Soft Landing: $171M of DeFi loans were liquidated in two hours on Dec 3, 2026. AI agents bid to rescue yours.';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

type Font = { name: string; data: ArrayBuffer; weight: 500 | 600; style: 'normal' };

/**
 * Loads one Fontshare face as TrueType (the OG renderer cannot read woff2). If Fontshare is
 * unreachable at build time the card falls back to the default font instead of failing the build.
 */
async function fontshare(slug: string, name: string, weight: 500 | 600): Promise<Font | null> {
  try {
    const css = await fetch(`https://api.fontshare.com/v2/css?f[]=${slug}@${weight}&display=swap`, {
      signal: AbortSignal.timeout(4000),
    }).then((r) => r.text());
    const ttf = css.match(/url\('([^']+\.ttf)'\)/)?.[1];
    if (!ttf) return null;
    const data = await fetch(ttf.startsWith('//') ? `https:${ttf}` : ttf, { signal: AbortSignal.timeout(4000) }).then(
      (r) => r.arrayBuffer(),
    );
    return { name, data, weight, style: 'normal' };
  } catch {
    return null;
  }
}

export default async function OpengraphImage() {
  const fonts = (
    await Promise.all([fontshare('clash-display', 'Clash Display', 600), fontshare('satoshi', 'Satoshi', 500)])
  ).filter((f): f is Font => f !== null);

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px 72px',
          background:
            'radial-gradient(900px 520px at 8% -10%, rgba(255,120,38,0.20), transparent 60%), radial-gradient(760px 480px at 100% 110%, rgba(57,225,198,0.16), transparent 65%), #05070a',
          color: '#e9eef4',
          fontFamily: 'Satoshi',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            <svg width="56" height="56" viewBox="0 0 32 32">
              <defs>
                <linearGradient id="d" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#ffb224" />
                  <stop offset="0.55" stopColor="#ff4b2b" />
                  <stop offset="1" stopColor="#39e1c6" />
                </linearGradient>
              </defs>
              <rect x="0.75" y="0.75" width="30.5" height="30.5" rx="8" fill="#0c1117" stroke="rgba(168,190,214,0.22)" strokeWidth="1.5" />
              <path d="M6 8c4 0 6 2.5 8 7.5S18.5 23 26 23" fill="none" stroke="url(#d)" strokeWidth="2.6" strokeLinecap="round" />
              <path d="M6 26h20" stroke="rgba(168,190,214,0.35)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2.5 3" />
              <circle cx="26" cy="23" r="2.2" fill="#39e1c6" />
            </svg>
            <div style={{ fontFamily: 'Clash Display', fontSize: 34, letterSpacing: '-0.01em' }}>Soft Landing</div>
          </div>
          <div
            style={{
              display: 'flex',
              padding: '10px 18px',
              borderRadius: 999,
              border: '1.5px solid rgba(57,225,198,0.45)',
              color: '#39e1c6',
              fontSize: 20,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
            }}
          >
            Hedera testnet
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 24 }}>
            <div
              style={{
                fontFamily: 'Clash Display',
                fontSize: 156,
                lineHeight: 0.9,
                letterSpacing: '-0.03em',
                backgroundImage: 'linear-gradient(100deg, #ffb224 0%, #ff7a26 45%, #ff4b2b 100%)',
                backgroundClip: 'text',
                color: 'transparent',
              }}
            >
              $171M
            </div>
            <div style={{ display: 'flex', fontSize: 34, color: '#9aa6b4', maxWidth: 560, lineHeight: 1.2 }}>
              of DeFi loans liquidated in two hours on Dec 3, 2026
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              fontFamily: 'Clash Display',
              fontSize: 56,
              lineHeight: 1.06,
              letterSpacing: '-0.015em',
            }}
          >
            <div style={{ display: 'flex' }}>AI agents bid to rescue yours.</div>
            <div style={{ display: 'flex' }}>
              You say&nbsp;<span style={{ color: '#39e1c6' }}>“land it”.</span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 22, color: '#7d8896' }}>
          <div style={{ display: 'flex' }}>Sealed drand bids · HCS audit trail · on-chain mandate</div>
          <div style={{ display: 'flex' }}>Source: Sentora via Blockster</div>
        </div>
      </div>
    ),
    { ...size, fonts },
  );
}
