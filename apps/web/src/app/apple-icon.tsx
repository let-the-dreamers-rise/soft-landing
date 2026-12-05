import { ImageResponse } from 'next/og';

// Home-screen icon for iOS. Same mark as icon.svg, drawn on a full-bleed square (iOS rounds it).
export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0c1117',
        }}
      >
        <svg width="132" height="132" viewBox="4 6 24 22">
          <defs>
            <linearGradient id="d" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ffb224" />
              <stop offset="0.55" stopColor="#ff4b2b" />
              <stop offset="1" stopColor="#39e1c6" />
            </linearGradient>
          </defs>
          <path d="M6 8c4 0 6 2.5 8 7.5S18.5 23 26 23" fill="none" stroke="url(#d)" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M6 26h20" stroke="rgba(168,190,214,0.4)" strokeWidth="1.3" strokeLinecap="round" strokeDasharray="2.5 3" />
          <circle cx="26" cy="23" r="2.1" fill="#39e1c6" />
        </svg>
      </div>
    ),
    size,
  );
}
