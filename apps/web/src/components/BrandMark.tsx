/** Soft Landing mark: a descent path that flattens onto the runway before it touches down. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sl-descent" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffb224" />
          <stop offset="0.55" stopColor="#ff4b2b" />
          <stop offset="1" stopColor="#39e1c6" />
        </linearGradient>
      </defs>
      <rect x="0.75" y="0.75" width="30.5" height="30.5" rx="8" fill="#0c1117" stroke="rgba(168,190,214,0.22)" strokeWidth="1.5" />
      <path d="M6 8c4 0 6 2.5 8 7.5S18.5 23 26 23" fill="none" stroke="url(#sl-descent)" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M6 26h20" stroke="rgba(168,190,214,0.35)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2.5 3" />
      <circle cx="26" cy="23" r="2.2" fill="#39e1c6" />
    </svg>
  );
}
