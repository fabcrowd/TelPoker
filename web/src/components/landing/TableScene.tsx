import type { ReactNode } from "react";
import styles from "./Landing.module.css";

// An illustration only: no players, no amounts, and none of the live table's markup (tp-card, data-card), so nothing can take it for a table.
// The suit shapes, card layout and colours are those of CardFace.tsx and lamplight.css, which draw the real table.
const SUITS = {
  s: { color: "var(--suit-s)", path: "M12 2C12 2 3 9.6 3 14.3 3 17 5.1 19 7.6 19c1.5 0 2.8-.7 3.6-1.8L9.8 22h4.4l-1.4-4.8c.8 1.1 2.1 1.8 3.6 1.8 2.5 0 4.6-2 4.6-4.7C21 9.6 12 2 12 2z" },
  h: { color: "var(--suit-h)", path: "M12 21.5C12 21.5 2.5 14.6 2.5 8.6 2.5 5.5 4.9 3.2 7.8 3.2c1.7 0 3.2.8 4.2 2.2 1-1.4 2.5-2.2 4.2-2.2 2.9 0 5.3 2.3 5.3 5.4 0 6-9.5 12.9-9.5 12.9z" },
  c: { color: "var(--suit-c)", path: "M12 2.2a4.4 4.4 0 0 1 3.6 6.9 4.4 4.4 0 1 1-2.5 7.4L14.4 22H9.6l1.3-5.5a4.4 4.4 0 1 1-2.5-7.4A4.4 4.4 0 0 1 12 2.2z" },
  d: { color: "var(--suit-d)", path: "M12 1.8 20 12 12 22.2 4 12z" },
} as const;
type Suit = keyof typeof SUITS;

const CARD = { w: 100, h: 140 };
const SUIT_BOX = 24;

/** A 100 x 140 card with its top left corner at 0,0. */
function Card({ rank, suit }: { rank: string; suit: Suit }) {
  const { color, path } = SUITS[suit];
  return (
    <g fill={color}>
      <rect className={styles.cardShadow} x="1" y="5" width={CARD.w} height={CARD.h} rx="10" />
      <rect width={CARD.w} height={CARD.h} rx="10" fill="url(#ls-card)" stroke="var(--card-edge)" />
      <text className={styles.rank} x="9" y="42">
        {rank}
      </text>
      <path d={path} transform={`translate(8 54) scale(${30 / SUIT_BOX})`} />
      <path d={path} transform={`translate(42 80) scale(${50 / SUIT_BOX})`} opacity="0.92" />
    </g>
  );
}

function CardBack() {
  return (
    <g>
      <rect className={styles.cardShadow} x="1" y="5" width={CARD.w} height={CARD.h} rx="10" />
      <rect width={CARD.w} height={CARD.h} rx="10" fill="#f3efe2" />
      <rect x="6" y="6" width={CARD.w - 12} height={CARD.h - 12} rx="6" fill="url(#ls-back)" />
      <rect x="6" y="6" width={CARD.w - 12} height={CARD.h - 12} rx="6" fill="url(#ls-lattice)" />
    </g>
  );
}

function Place({ x, y, turn = 0, scale = 1, children }: { x: number; y: number; turn?: number; scale?: number; children: ReactNode }) {
  return <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${scale})`}>{children}</g>;
}

const CHIP = { rx: 31, ry: 13, thick: 9 };
const CHIP_SIDE = `M${-CHIP.rx} 0v${CHIP.thick}a${CHIP.rx} ${CHIP.ry} 0 0 0 ${CHIP.rx * 2} 0V0z`;
const CHIP_COLORS = { red: "#d8402f", green: "#1f8f62", black: "#2b333a", violet: "#6a45b8" } as const;

/** Chips seen from the seat, bottom one first. */
function Chips({ x, y, chips }: { x: number; y: number; chips: readonly (keyof typeof CHIP_COLORS)[] }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <ellipse className={styles.chipShadow} cx="7" cy={CHIP.thick + 5} rx={CHIP.rx + 5} ry={CHIP.ry + 3} />
      {chips.map((name, i) => (
        // Real stacks are never quite straight.
        <g key={i} transform={`translate(${i % 2 === 0 ? 0 : 1.5} ${-i * (CHIP.thick + 1)})`}>
          <path d={CHIP_SIDE} fill={CHIP_COLORS[name]} />
          <path d={CHIP_SIDE} fill="url(#ls-chipside)" />
          <path d={`M-20 ${CHIP.ry - 3}v${CHIP.thick}M0 ${CHIP.ry}v${CHIP.thick}M20 ${CHIP.ry - 3}v${CHIP.thick}`} stroke="#fff" strokeOpacity="0.85" strokeWidth="7" />
          <ellipse rx={CHIP.rx} ry={CHIP.ry} fill={CHIP_COLORS[name]} />
          <ellipse rx={CHIP.rx - 3} ry={CHIP.ry - 1.8} fill="none" stroke="#fff" strokeOpacity="0.88" strokeWidth="4.5" pathLength="16" strokeDasharray="1 1" />
          <ellipse rx={CHIP.rx - 11} ry={CHIP.ry - 5} fill="#fff" fillOpacity="0.12" stroke="#fff" strokeOpacity="0.3" />
        </g>
      ))}
    </g>
  );
}

/** One ring of the table: the table's outline drawn in by some distance. */
const OUTLINE = { x: 40, y: 178, w: 1200, h: 540 };
function ring(inset: number) {
  const height = OUTLINE.h - inset * 2;
  return { x: OUTLINE.x + inset, y: OUTLINE.y + inset, width: OUTLINE.w - inset * 2, height, rx: height / 2 };
}

const BOARD = { x: 356, y: 282, step: 117 };
const FLOP = [
  { rank: "J", suit: "h" },
  { rank: "8", suit: "c" },
  { rank: "4", suit: "d" },
] as const;
const UNDEALT = [3, 4];

/** The table under the lamp, seen from the player's seat. The centre of the table is at x = 640. */
export function TableScene() {
  return (
    <svg className={styles.scene} viewBox="0 0 1280 840" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="ls-rail" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5a4233" />
          <stop offset="0.3" stopColor="var(--rail-hi)" />
          <stop offset="0.7" stopColor="var(--rail-mid)" />
          <stop offset="1" stopColor="#2c2019" />
        </linearGradient>
        <linearGradient id="ls-walnut" x1="0" y1="0" x2="1" y2="0.25">
          <stop offset="0" stopColor="#38220f" />
          <stop offset="0.45" stopColor="#6b4524" />
          <stop offset="1" stopColor="#38220f" />
        </linearGradient>
        <radialGradient id="ls-felt" cx="0.5" cy="0.4" r="0.62">
          <stop offset="0" stopColor="#2f949e" />
          <stop offset="0.34" stopColor="var(--felt-hi)" />
          <stop offset="0.68" stopColor="var(--felt-mid)" />
          <stop offset="1" stopColor="var(--felt-lo)" />
        </radialGradient>
        <linearGradient id="ls-cone" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd696" stopOpacity="0.26" />
          <stop offset="1" stopColor="#ffd696" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="ls-shade" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#0d1215" />
          <stop offset="0.4" stopColor="#2a353c" />
          <stop offset="1" stopColor="#0d1215" />
        </linearGradient>
        <linearGradient id="ls-card" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" />
          <stop offset="1" stopColor="var(--card-face)" />
        </linearGradient>
        <linearGradient id="ls-back" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#1b6e78" />
          <stop offset="1" stopColor="#0c3d45" />
        </linearGradient>
        <linearGradient id="ls-chipside" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#000" stopOpacity="0.5" />
          <stop offset="0.4" stopColor="#000" stopOpacity="0.12" />
          <stop offset="1" stopColor="#000" stopOpacity="0.55" />
        </linearGradient>
        <pattern id="ls-lattice" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M0 0h11M0 0v11" stroke="var(--brass-300)" strokeOpacity="0.42" strokeWidth="2" />
        </pattern>
        <pattern id="ls-weave" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M0 0h4" stroke="#fff" strokeOpacity="0.05" />
          <path d="M0 0v4" stroke="#000" strokeOpacity="0.1" />
        </pattern>
      </defs>

      <rect className={styles.tableShadow} {...ring(6)} transform="translate(0 46)" />
      <rect {...ring(0)} fill="#0c0807" transform="translate(0 20)" />
      <rect data-testid="landing-table" {...ring(0)} fill="url(#ls-rail)" />
      <rect {...ring(2)} fill="none" stroke="#fff" strokeOpacity="0.1" strokeWidth="2" />
      <rect {...ring(36)} fill="url(#ls-walnut)" stroke="#0c0807" strokeWidth="3" />
      <rect {...ring(47)} fill="none" stroke="var(--brass-600)" strokeWidth="4" />
      <rect className={styles.pulse} {...ring(47)} pathLength="1" />
      <rect {...ring(58)} fill="url(#ls-felt)" stroke="#06181b" strokeWidth="4" />
      <rect {...ring(60)} fill="url(#ls-weave)" />
      <rect {...ring(104)} fill="none" stroke="#fff" strokeOpacity="0.13" strokeWidth="2" />

      <path className={styles.cone} d="M556 112h168l290 460H266z" fill="url(#ls-cone)" />
      <path d="M640 0v46" stroke="#2a353c" strokeWidth="5" />
      <path d="M612 44h56l72 66H540z" fill="url(#ls-shade)" />
      <path d="M612 44h56" stroke="var(--brass-600)" strokeWidth="4" />
      <ellipse cx="640" cy="110" rx="100" ry="10" fill="#ffe3ae" stroke="var(--brass-700)" strokeWidth="3" />

      <Place x={206} y={300} turn={-14} scale={0.66}>
        <CardBack />
      </Place>
      <Place x={246} y={290} turn={-4} scale={0.66}>
        <CardBack />
      </Place>
      <Place x={968} y={284} turn={4} scale={0.66}>
        <CardBack />
      </Place>
      <Place x={1010} y={290} turn={14} scale={0.66}>
        <CardBack />
      </Place>
      <Chips x={286} y={478} chips={["black", "black", "red"]} />
      <Chips x={994} y={478} chips={["black", "black", "red"]} />

      {UNDEALT.map((slot) => (
        <rect key={slot} x={BOARD.x + slot * BOARD.step} y={BOARD.y} width={CARD.w} height={CARD.h} rx="10" fill="#000" fillOpacity="0.16" stroke="#fff" strokeOpacity="0.18" strokeWidth="2" strokeDasharray="7 6" />
      ))}
      {FLOP.map(({ rank, suit }, i) => (
        <Place key={rank} x={BOARD.x + i * BOARD.step} y={BOARD.y}>
          <g className={styles.dealt}>
            <Card rank={rank} suit={suit} />
          </g>
        </Place>
      ))}

      <Chips x={566} y={494} chips={["violet", "violet", "black"]} />
      <Chips x={714} y={494} chips={["red", "red", "red"]} />
      <Chips x={640} y={506} chips={["green", "green", "green", "green"]} />

      <Place x={492} y={572} turn={-7} scale={1.62}>
        <g className={styles.dealt}>
          <Card rank="A" suit="s" />
        </g>
      </Place>
      <Place x={634} y={554} turn={6} scale={1.62}>
        <g className={styles.dealt}>
          <Card rank="J" suit="s" />
        </g>
      </Place>

      <circle cx="424" cy="609" r="21" fill="#000" fillOpacity="0.45" />
      <circle cx="424" cy="604" r="21" fill="#f1eee4" />
      <text className={styles.dealer} x="424" y="612">
        D
      </text>
    </svg>
  );
}
