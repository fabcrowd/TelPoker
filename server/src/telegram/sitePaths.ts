// Every page of the site the bot links to, in one place: the site's help content will move to a /help page later.
export const SITE_PATHS = {
  home: "/",
  about: "/about",
  terms: "/terms",
  leaderboard: "/leaderboard",
  login: "/login",
  practice: "/practice",
  table: (id: number): string => `/table/${id}`,
  player: (username: string): string => `/players/${encodeURIComponent(username)}`,
} as const;
