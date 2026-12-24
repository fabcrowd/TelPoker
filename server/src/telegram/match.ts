// Matches a typed question to the answers by their keywords. No outside service sees what a person writes.
import type { Answer } from "./answers";

export type Match = { kind: "one"; answer: Answer } | { kind: "several"; answers: Answer[] } | { kind: "none" };

/** A phrase says more than a single word. */
const PHRASE_SCORE = 3;
const WORD_SCORE = 2;
/** The best answer stands alone when it leads the next one by this much. */
const CLEAR_LEAD = 2;
const MAX_CHOICES = 4;

/** Lower case words between single spaces, plural "s" dropped. */
function normalize(text: string): string {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return ` ${words.map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)).join(" ")} `;
}

export function matchQuestion(text: string, answers: readonly Answer[]): Match {
  const asked = normalize(text);
  const scored = answers
    .map((answer) => ({
      answer,
      score: answer.keywords.reduce((sum, k) => (asked.includes(normalize(k)) ? sum + (k.includes(" ") ? PHRASE_SCORE : WORD_SCORE) : sum), 0),
    }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (best === undefined) return { kind: "none" };
  const near = scored.filter((s) => best.score - s.score < CLEAR_LEAD);
  if (near.length === 1) return { kind: "one", answer: best.answer };
  return { kind: "several", answers: near.slice(0, MAX_CHOICES).map((s) => s.answer) };
}
