import type { ChatMessageView } from "@telcoinpoker/shared";
import { PREVIEW_CHARS, speechPreview } from "../../lib/chat/room";
import { bubbleChars, bubblePlace, type BubblePlace, type CardSize, type Layout, type Point, type Side } from "../../lib/table/layout";
import styles from "./Chat.module.css";

export interface SpeechBubbleProps {
  message: ChatMessageView;
  layout: Layout;
  at: Point;
  side: Side;
  isHero: boolean;
  seatNo: number;
  fit: number;
  onOpen: () => void;
  /** The portraits of the table's seats, the viewer's first: the bubble covers none of the other plates. */
  seats: readonly Point[];
  /** The stage's own scale, with no floor. */
  read: number;
  /** The size the cards are drawn at. */
  cs: CardSize;
}

/** Where the tail stands along its edge: as near the aim as the bubble, which may be narrower than its place, allows. */
function tailAt(p: BubblePlace): Record<string, string> {
  const along = (from: number | string): string => `clamp(8px, ${typeof from === "number" ? `${from}px` : from}, calc(100% - 8px))`;
  if (p.tail === "left" || p.tail === "right") return p.bottom === undefined ? { "--tt": along(p.aim.y - (p.top ?? 0)) } : { "--tb": along(p.bottom - p.aim.y) };
  if (p.right !== undefined) return { "--tr": along(p.right - p.aim.x) };
  const off = p.aim.x - (p.left ?? 0);
  return { "--tl": along(p.centered ? `calc(50% + ${off}px)` : off) };
}

/** What a seated player just wrote, at their portrait. Screen readers have the chat itself, so the bubble is not read out. */
export function SpeechBubble({ message, layout, at, side, isHero, seatNo, fit, onOpen, seats, read, cs }: SpeechBubbleProps) {
  const p = bubblePlace(layout, at, side, isHero, fit, seats, read, cs);
  const position = { ...(p.right === undefined ? { left: p.left } : { right: layout.w - p.right }), ...(p.bottom === undefined ? { top: p.top } : { bottom: layout.h - p.bottom }), width: "max-content", maxWidth: p.maxWidth, ...(p.centered ? { translate: "-50% 0" } : {}), ...tailAt(p), ["--bubble-read" as string]: read };
  return (
    <button key={message.id} type="button" className={styles.bubble} data-tail={p.tail} style={position} onClick={onOpen} tabIndex={-1} aria-hidden="true" data-hotkeys="off" data-testid={`seat-${seatNo}-speech`}>
      <span style={{ WebkitLineClamp: p.lines }}>{speechPreview(message.text, Math.min(PREVIEW_CHARS, bubbleChars(layout, p.maxWidth, read, p.lines)))}</span>
    </button>
  );
}
