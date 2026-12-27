import type { ReactNode } from "react";

// Lucide icons (ISC licence), drawn inline as UI-DESIGN 3.3 says.
function Icon({ size = 20, children }: { size?: number; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export const ZapIcon = () => (
  <Icon size={16}>
    <path d="M13 2 3 14h9l-1 8 10-12h-9z" />
  </Icon>
);

const CHIP_STEP = 6;

/** One, two or three chips in a row, for a table's stakes. */
export const ChipsIcon = ({ count }: { count: number }) => (
  <svg width={12 + CHIP_STEP * (count - 1)} height="12" viewBox={`0 0 ${12 + CHIP_STEP * (count - 1)} 12`} fill="var(--ink-800)" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" focusable="false">
    {Array.from({ length: count }, (_, i) => (
      <g key={i}>
        <circle data-chip cx={6 + CHIP_STEP * i} cy="6" r="5" />
        <circle cx={6 + CHIP_STEP * i} cy="6" r="1.5" />
      </g>
    ))}
  </svg>
);

