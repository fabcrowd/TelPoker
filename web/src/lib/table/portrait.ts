const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** A stable portrait number for a username (FNV-1a), the same on every page and every visit. */
export function portraitIndex(name: string, count: number): number {
  let hash = FNV_OFFSET;
  for (const ch of name) hash = Math.imul(hash ^ (ch.codePointAt(0) ?? 0), FNV_PRIME);
  // The low bits of FNV-1a follow the last character closely, so the high half is folded in.
  return ((hash ^ (hash >>> 16)) >>> 0) % count;
}

/** Two letters for a username: "river_fox" is RF, "alice" is AL. */
export function initials(name: string): string {
  const [first = "", second] = name.split(/[^\p{L}\p{N}]+/u).filter((part) => part !== "");
  return (second ? first.slice(0, 1) + second.slice(0, 1) : first.slice(0, 2)).toUpperCase() || "?";
}
