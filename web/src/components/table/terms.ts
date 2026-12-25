/** The words of the table a first-time player may not know: 20 words or fewer each. `anchor` is the section of /learn. */
export const TERMS = {
  "blinds": "Two forced bets that start each hand: the small blind, then the big blind.",
  "hand-fee": "Paid each hand you are dealt into. It repays the network's cost of putting the hand on the chain.",
  "to-call": "What you must put in to stay in the hand, and what you can win.",
  "pot-odds": "Your call as a share of the final pot. A lower number is a better price.",
  "session-key": "Your session key lets you play turns without wallet pop-ups. The chip shows time left.",
  "lobby-balance": "Chips kept for you between tables. A buy-in comes from here, and a leftover stack returns here.",
} as const;

export type TermId = keyof typeof TERMS;

export const anchorOf = (id: TermId): string => (id === "to-call" ? "pot-odds" : id);
