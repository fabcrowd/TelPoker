/** One lamp over an empty table, drawn with the room's own colours. Decoration: the page's words say what happened. */
export function LampDrawing({ lit, className }: { lit: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 480 340" className={className} aria-hidden="true" data-lamp={lit ? "lit" : "out"}>
      <defs>
        <linearGradient id="lamp-beam" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--brass-300)" stopOpacity="0.2" />
          <stop offset="1" stopColor="var(--brass-300)" stopOpacity="0.03" />
        </linearGradient>
        <radialGradient id="lamp-felt" cx="0.5" cy="0.45" r="0.6">
          <stop offset="0" stopColor="var(--felt-hi)" />
          <stop offset="0.55" stopColor="var(--felt-mid)" />
          <stop offset="1" stopColor="var(--felt-lo)" />
        </radialGradient>
      </defs>

      <ellipse cx="240" cy="266" rx="222" ry="66" fill="var(--rail-lo)" />
      <ellipse cx="240" cy="258" rx="222" ry="66" fill={lit ? "var(--rail-hi)" : "var(--rail-mid)"} />
      <ellipse cx="240" cy="258" rx="205" ry="56" fill="none" stroke={lit ? "var(--brass-600)" : "var(--line-strong)"} strokeWidth="1.5" />
      <ellipse cx="240" cy="258" rx="196" ry="51" fill={lit ? "url(#lamp-felt)" : "var(--ink-700)"} />

      {lit ? <path d="M198 88 L282 88 L400 262 A160 38 0 0 1 80 262 Z" fill="url(#lamp-beam)" /> : null}

      <path d="M240 0 V42" stroke="var(--line-strong)" strokeWidth="2" />
      <rect x="231" y="40" width="18" height="12" rx="3" fill={lit ? "var(--brass-600)" : "var(--ink-600)"} />
      <path d="M226 52 H254 L290 88 H190 Z" fill={lit ? "var(--brass-500)" : "var(--ink-600)"} />
      <ellipse cx="240" cy="88" rx="50" ry="6" fill={lit ? "var(--brass-300)" : "var(--ink-700)"} />
    </svg>
  );
}
