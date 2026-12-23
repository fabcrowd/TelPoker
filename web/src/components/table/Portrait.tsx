import { parsePortrait, type PortraitChoice } from "@telcoinpoker/shared";
import { memo, type ReactNode } from "react";
import { initials, portraitIndex } from "../../lib/table/portrait";
import styles from "./Table.module.css";

// Original drawings in the Lamplight palette, grown from the prototype's six (docs/design/prototype/view.mjs): a disc, shoulders, a head, hair and one detail.
const HAIR = {
  short: "M19 23c0-8 5-12 11-12s11 4 11 12c-3-4-7-6-11-6s-8 2-11 6z",
  bob: "M17 30c-3-12 4-20 13-20s16 8 13 20c-1-8-6-12-13-12s-12 4-13 12z",
  crop: "M19 22c0-7 5-11 11-11s11 4 11 11c-3-3-7-4-11-4s-8 1-11 4z",
  swept: "M18 27c-2-10 4-17 12-17s14 7 12 17c-2-6-6-9-12-9s-10 3-12 9z",
  long: "M17 40c-3-14-1-30 13-30s16 16 13 30l-4-1c2-9 1-19-9-20-10 1-11 11-9 20z",
  tall: "M19 22c-2-10 4-16 11-16s13 6 11 16c-3-4-6-6-11-6s-8 2-11 6z",
  parted: "M18 25c-1-10 5-15 12-15s13 5 12 15c-2-5-4-7-8-8-5 0-12 1-16 8z",
} as const;

const DETAILS = {
  none: null,
  glasses: (
    <g fill="none" stroke="#14181b" strokeWidth="1.4">
      <circle cx="25.5" cy="26" r="3.6" />
      <circle cx="34.5" cy="26" r="3.6" />
      <path d="M29.1 26h1.8" />
    </g>
  ),
  shades: <path d="M20.5 23.5h19v2.5c0 3-7 3.600-8.500 0h-2c-1.500 3.600-8.500 3-8.500 0z" fill="#0b0f12" />,
  beard: <path d="M19 27c1 3 4 3.500 6 3h10c2 .5 5 0 6-3 1 7-4 12.500-11 12.500S18 34 19 27z" fill="#3d2c22" />,
  cap: <path d="M18 21c0-7 5-11 12-11s12 4 12 11l6 1.500c-1 2-3 2-5 1.500-8-2.500-17-2.500-25 0z" fill="#8a3345" />,
  hat: <path d="M12 21c3 1 9 2 18 2s15-1 18-2c-1-2-5-3-7-3-1-7-4-9-7-9-2 0-3 1-4 1s-2-1-4-1c-3 0-6 2-7 9-2 0-6 1-7 3z" fill="#e9b44c" />,
  band: <path d="M18.700 21.500c7-3 15.600-3 22.600 0l-.3 3.200c-7-2.800-15-2.800-22 0z" fill="#4cc2ff" />,
} as const;

interface Look {
  disc: string;
  coat: string;
  skin: string;
  hair: keyof typeof HAIR;
  hairColour: string;
  detail: keyof typeof DETAILS;
}

const LOOKS: readonly Look[] = [
  { disc: "#c9963a", coat: "#3d2c22", skin: "#d9a77e", hair: "short", hairColour: "#3d2c22", detail: "none" },
  { disc: "#8a3345", coat: "#40131d", skin: "#f3d9c0", hair: "bob", hairColour: "#14181b", detail: "none" },
  { disc: "#1f6f5c", coat: "#0f3d33", skin: "#7a4a2e", hair: "crop", hairColour: "#17110d", detail: "none" },
  { disc: "#5b4a7a", coat: "#2c2540", skin: "#e8c4a2", hair: "swept", hairColour: "#c9963a", detail: "none" },
  { disc: "#2a5f8f", coat: "#162f48", skin: "#f0d2b6", hair: "parted", hairColour: "#6b4a2a", detail: "none" },
  { disc: "#46525a", coat: "#1e252a", skin: "#e2b998", hair: "crop", hairColour: "#8d9ca6", detail: "glasses" },
  { disc: "#1b6e78", coat: "#0c3d45", skin: "#c68a5e", hair: "short", hairColour: "#3d2c22", detail: "beard" },
  { disc: "#7a5a24", coat: "#14181b", skin: "#8d5a3a", hair: "tall", hairColour: "#17110d", detail: "band" },
  { disc: "#33506b", coat: "#8a3345", skin: "#f0d2b6", hair: "short", hairColour: "#6b4a2a", detail: "cap" },
  { disc: "#6b2433", coat: "#1e252a", skin: "#d9a77e", hair: "long", hairColour: "#2b1a12", detail: "glasses" },
  { disc: "#2a8a5a", coat: "#0f4029", skin: "#f3d9c0", hair: "long", hairColour: "#a3532b", detail: "none" },
  { disc: "#3f3a66", coat: "#c9963a", skin: "#7a4a2e", hair: "bob", hairColour: "#17110d", detail: "shades" },
  { disc: "#1f4687", coat: "#112a55", skin: "#e2b998", hair: "crop", hairColour: "#46525a", detail: "hat" },
  { disc: "#8f5a3a", coat: "#40281a", skin: "#5c3825", hair: "tall", hairColour: "#0b0f12", detail: "glasses" },
];

export const PORTRAIT_COUNT = LOOKS.length;

interface PortraitOption<V extends string = string> {
  value: V;
  name: string;
}

type PortraitOptions = { readonly [P in keyof Look]: readonly PortraitOption<Look[P]>[] };

// The parts a player can choose, each list in order of first appearance in LOOKS. A stored code holds the option numbers (the index in these lists):
// append new options, never remove or reorder one.
// The page deploys before the server, so an appended option cannot be saved until the server that knows it is running (it answers 400 for an unknown number).
export const PORTRAIT_OPTIONS: PortraitOptions = {
  disc: [
    { value: "#c9963a", name: "Brass" },
    { value: "#8a3345", name: "Wine red" },
    { value: "#1f6f5c", name: "Pine green" },
    { value: "#5b4a7a", name: "Plum" },
    { value: "#2a5f8f", name: "Steel blue" },
    { value: "#46525a", name: "Slate" },
    { value: "#1b6e78", name: "Teal" },
    { value: "#7a5a24", name: "Bronze" },
    { value: "#33506b", name: "Denim" },
    { value: "#6b2433", name: "Claret" },
    { value: "#2a8a5a", name: "Emerald" },
    { value: "#3f3a66", name: "Indigo" },
    { value: "#1f4687", name: "Royal blue" },
    { value: "#8f5a3a", name: "Copper" },
  ],
  coat: [
    { value: "#3d2c22", name: "Dark brown" },
    { value: "#40131d", name: "Oxblood" },
    { value: "#0f3d33", name: "Dark pine" },
    { value: "#2c2540", name: "Aubergine" },
    { value: "#162f48", name: "Navy" },
    { value: "#1e252a", name: "Charcoal" },
    { value: "#0c3d45", name: "Deep teal" },
    { value: "#14181b", name: "Black" },
    { value: "#8a3345", name: "Wine red" },
    { value: "#0f4029", name: "Forest green" },
    { value: "#c9963a", name: "Brass" },
    { value: "#112a55", name: "Midnight blue" },
    { value: "#40281a", name: "Chestnut" },
  ],
  skin: [
    { value: "#d9a77e", name: "Tan" },
    { value: "#f3d9c0", name: "Porcelain" },
    { value: "#7a4a2e", name: "Brown" },
    { value: "#e8c4a2", name: "Light beige" },
    { value: "#f0d2b6", name: "Fair" },
    { value: "#e2b998", name: "Warm beige" },
    { value: "#c68a5e", name: "Bronze" },
    { value: "#8d5a3a", name: "Umber" },
    { value: "#5c3825", name: "Deep brown" },
  ],
  hair: [
    { value: "short", name: "Short" },
    { value: "bob", name: "Bob" },
    { value: "crop", name: "Crop" },
    { value: "swept", name: "Swept back" },
    { value: "parted", name: "Parted" },
    { value: "tall", name: "Tall" },
    { value: "long", name: "Long" },
  ],
  hairColour: [
    { value: "#3d2c22", name: "Dark brown" },
    { value: "#14181b", name: "Black" },
    { value: "#17110d", name: "Espresso" },
    { value: "#c9963a", name: "Golden blond" },
    { value: "#6b4a2a", name: "Light brown" },
    { value: "#8d9ca6", name: "Silver gray" },
    { value: "#2b1a12", name: "Deep brown" },
    { value: "#a3532b", name: "Auburn" },
    { value: "#46525a", name: "Slate gray" },
    { value: "#0b0f12", name: "Jet black" },
  ],
  detail: [
    { value: "none", name: "None" },
    { value: "glasses", name: "Glasses" },
    { value: "beard", name: "Beard" },
    { value: "band", name: "Headband" },
    { value: "cap", name: "Cap" },
    { value: "shades", name: "Sunglasses" },
    { value: "hat", name: "Hat" },
  ],
};

/** The choice that draws the portrait a username gets on its own, so the editor starts from what the player has today. */
export function automaticPortrait(name: string): PortraitChoice {
  const look = LOOKS[portraitIndex(name, LOOKS.length)]!;
  const number = <P extends keyof Look>(part: P): number => PORTRAIT_OPTIONS[part].findIndex((option) => option.value === look[part]);
  return { disc: number("disc"), coat: number("coat"), skin: number("skin"), hair: number("hair"), hairColour: number("hairColour"), detail: number("detail") };
}

function chosenLook(choice: PortraitChoice): Look {
  return {
    disc: PORTRAIT_OPTIONS.disc[choice.disc]!.value,
    coat: PORTRAIT_OPTIONS.coat[choice.coat]!.value,
    skin: PORTRAIT_OPTIONS.skin[choice.skin]!.value,
    hair: PORTRAIT_OPTIONS.hair[choice.hair]!.value,
    hairColour: PORTRAIT_OPTIONS.hairColour[choice.hairColour]!.value,
    detail: PORTRAIT_OPTIONS.detail[choice.detail]!.value,
  };
}

function Drawing({ look, index, code }: { look: Look; index: number | "custom"; code?: string }): ReactNode {
  return (
    <svg className={styles.portrait} viewBox="0 0 60 60" aria-hidden="true" focusable="false" data-portrait={index} data-portrait-code={code}>
      <circle cx="30" cy="30" r="30" fill={look.disc} />
      <path d="M8 60c0-13 10-20 22-20s22 7 22 20z" fill={look.coat} />
      <circle cx="30" cy="25" r="11" fill={look.skin} />
      <path d={HAIR[look.hair]} fill={look.hairColour} />
      {DETAILS[look.detail]}
    </svg>
  );
}

interface PortraitProps {
  name: string;
  variant?: number | null;
  /** The portrait the player chose, if any. */
  code?: string | null;
}

/** The player's picture: the one they chose, else one of the drawn portraits, always the same for a username, or two letters when `variant` names no portrait. */
export const Portrait = memo(function Portrait({ name, variant = portraitIndex(name, LOOKS.length), code }: PortraitProps) {
  const choice = code ? parsePortrait(code) : null;
  if (code && choice) return <Drawing look={chosenLook(choice)} index="custom" code={code} />;
  const look = variant === null ? undefined : LOOKS[variant];
  return look && variant !== null ? <Drawing look={look} index={variant} /> : <span aria-hidden="true">{initials(name)}</span>;
});
