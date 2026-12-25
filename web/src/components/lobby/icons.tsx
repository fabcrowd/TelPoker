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

export const CoinIcon = () => (
  <Icon size={16}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="3.5" />
  </Icon>
);

export const EyeIcon = () => (
  <Icon size={16}>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

export const ShieldOffIcon = () => (
  <Icon size={16}>
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <path d="m3 3 18 18" />
  </Icon>
);

export const SeatIcon = () => (
  <Icon>
    <path d="M19 9V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v3" />
    <path d="M3 16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z" />
    <path d="M5 18v2" />
    <path d="M19 18v2" />
  </Icon>
);

export const KeyIcon = () => (
  <Icon>
    <circle cx="7.5" cy="15.5" r="5.5" />
    <path d="m21 2-9.6 9.6" />
    <path d="m15.5 7.5 3 3L22 7l-3-3" />
  </Icon>
);

export const LeaveIcon = () => (
  <Icon>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <path d="m16 17 5-5-5-5" />
    <path d="M21 12H9" />
  </Icon>
);
