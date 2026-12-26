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
  /** Cards that share a chain never open in the same paint. */
  chain?: RevealChain;
}

export interface RevealChain {
  /** The least time between one card's opening being painted and the next one's opening. */
  gapMs: number;
  /** Calls back when the chain's last card lies open; null before its first card. */
  last: ((then: () => void) => void) | null;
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
/** How long a chained card waits for the frame that paints the card ahead of it before it goes on without one. */
const PAINT_WAIT_MS = 250;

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
  let frame: number | null = null;
  let over = false;
  let opened = false;
  const followers: (() => void)[] = [];
  const open = (): void => {
    opened = true;
    back?.remove();
    followers.splice(0).forEach((follow) => follow());
  };
  const flip = (delay: number): void => {
    if (!animate) return;
    running.push(
      card.animate(
        [
          { transform: `${TURN} rotateY(0deg)`, easing: "ease-in" },
          { transform: `${TURN} translateY(-6px) rotateY(90deg)`, offset: 0.5 },
          { transform: `${TURN} translateY(-6px) rotateY(-90deg)`, offset: 0.5, easing: "ease-out" },
          { transform: `${TURN} rotateY(0deg)` },
        ],
        { duration: o.turnMs, delay },
      ),
    );
  };
  if (o.turnAtMs !== null) {
    back = document.createElement("span");
    back.className = "tp-sweat-card";
    back.setAttribute("aria-hidden", "true");
    card.append(back);
    const { chain, turnAtMs } = o;
    if (chain === undefined) {
      flip(turnAtMs);
      if (o.onTurn) timers.push(setTimeout(o.onTurn, turnAtMs));
      // The back goes when the card is edge-on.
      timers.push(setTimeout(() => back?.remove(), turnAtMs + o.turnMs / 2));
    } else {
      const previous = chain.last;
      chain.last = (then) => (opened ? then() : void followers.push(then));
      const due = Date.now() + turnAtMs;
      const turn = (notBefore: number): void => {
        flip(0);
        o.onTurn?.();
        // The back goes when the card is edge-on, and not before the card ahead of it has been seen open for the chain's gap.
        timers.push(setTimeout(open, Math.max(o.turnMs / 2, notBefore - Date.now())));
      };
      if (previous === null) timers.push(setTimeout(() => turn(0), turnAtMs));
      else {
        previous(() => {
          if (over) return;
          let went = false;
          const go = (): void => {
            if (went) return;
            went = true;
            clearTimeout(fallback);
            if (frame !== null) cancelAnimationFrame(frame);
            const notBefore = Date.now() + chain.gapMs;
            timers.push(setTimeout(() => turn(notBefore), Math.max(0, due - Date.now())));
          };
          // A hidden tab gets no frames, and nobody sees it paint: there the card goes on by timer.
          const fallback = setTimeout(go, document.hidden ? 0 : PAINT_WAIT_MS);
          timers.push(fallback);
          // A frame callback runs before its paint and a timer set in it after that paint, so the gap starts from what was seen.
          if (!document.hidden) frame = requestAnimationFrame(go);
        });
      }
    }
  }
  return () => {
    over = true;
    timers.forEach(clearTimeout);
    if (frame !== null) cancelAnimationFrame(frame);
    running.forEach((a) => a.cancel());
    open();
  };
}
