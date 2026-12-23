import { EASE, type Point } from "./motion";

export interface DealCardOptions {
  /** How far the deck is from the card's place, in stage pixels; null when the card already lies in its place. */
  from: Point | null;
  /** When the card leaves the deck, in milliseconds from now. */
  startMs: number;
  flyMs: number;
  /** When the card turns face up; null for a card that stays face down. */
  turnAtMs: number | null;
  turnMs: number;
  onLeave?: () => void;
  onTurn?: () => void;
}

/** The distance from `card` to the middle of `deck`, in the stage's own pixels (the stage is scaled to its room). */
export function deckOffset(stage: HTMLElement, deck: Element | null, card: HTMLElement): Point | null {
  if (deck === null) return null;
  const scale = stage.offsetWidth > 0 ? stage.getBoundingClientRect().width / stage.offsetWidth : 1;
  const a = deck.getBoundingClientRect();
  const b = card.getBoundingClientRect();
  return { x: (a.left + a.width / 2 - b.left - b.width / 2) / scale, y: (a.top + a.height / 2 - b.top - b.height / 2) / scale };
}

const TURN = "perspective(600px)";

/**
 * One card from the dealer: it slides face down from the deck to its place and then turns over. The markup already holds the face, so
 * a back covers it until the card stands on its edge. Returns a function that shows the finished card at once.
 */
export function dealCard(card: HTMLElement, o: DealCardOptions): () => void {
  const animate = typeof card.animate === "function";
  const timers: ReturnType<typeof setTimeout>[] = [];
  const running: Animation[] = [];
  if (o.onLeave) timers.push(setTimeout(o.onLeave, o.startMs));
  if (animate && o.from !== null) {
    const { x, y } = o.from;
    running.push(
      card.animate(
        [
          { transform: `translate(${x}px, ${y}px) rotate(-10deg) scale(0.8)`, opacity: 0 },
          { opacity: 1, offset: 0.15 },
          { transform: "none", opacity: 1 },
        ],
        { duration: o.flyMs, delay: o.startMs, easing: EASE.out, fill: "backwards" },
      ),
    );
  }
  let back: HTMLElement | null = null;
  if (o.turnAtMs !== null) {
    back = document.createElement("span");
    back.className = "tp-sweat-card";
    back.setAttribute("aria-hidden", "true");
    card.append(back);
    if (animate) {
      running.push(
        card.animate(
          [
            { transform: `${TURN} rotateY(0deg)`, easing: "ease-in" },
            { transform: `${TURN} translateY(-6px) rotateY(90deg)`, offset: 0.5 },
            { transform: `${TURN} translateY(-6px) rotateY(-90deg)`, offset: 0.5, easing: "ease-out" },
            { transform: `${TURN} rotateY(0deg)` },
          ],
          { duration: o.turnMs, delay: o.turnAtMs },
        ),
      );
    }
    if (o.onTurn) timers.push(setTimeout(o.onTurn, o.turnAtMs));
    // The back goes when the card is edge-on.
    timers.push(setTimeout(() => back?.remove(), o.turnAtMs + o.turnMs / 2));
  }
  return () => {
    timers.forEach(clearTimeout);
    running.forEach((a) => a.cancel());
    back?.remove();
  };
}
