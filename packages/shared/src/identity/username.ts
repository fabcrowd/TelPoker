export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 16;

// Substring rule: stops impersonation such as "telcoin_support".
export const RESERVED_USERNAME_FRAGMENTS: readonly string[] = Object.freeze([
  "admin",
  "support",
  "staff",
  "telcoin",
  "official",
  "moderator",
  "dealer",
  "operator",
  "system",
  "security",
  "helpdesk",
  "root",
]);

// Ordinary words that contain a reserved fragment ("Stafford" has "staff", "Groot" has "root").
// A fragment hit is allowed only when its whole span lies inside one of these words, so
// "Stafford_Admin" and overlaps such as "grootelcoin" are still refused.
const ALLOWED_RESERVED_LOOKALIKES: readonly string[] = Object.freeze(["stafford", "groot"]);

interface Span {
  start: number;
  end: number;
}

function findSpans(text: string, needle: string): Span[] {
  const spans: Span[] = [];
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
    spans.push({ start: at, end: at + needle.length });
  }
  return spans;
}

function hasReservedFragment(usernameKey: string): boolean {
  const allowed = ALLOWED_RESERVED_LOOKALIKES.flatMap((word) => findSpans(usernameKey, word));
  return RESERVED_USERNAME_FRAGMENTS.some((fragment) =>
    findSpans(usernameKey, fragment).some(
      (hit) => !allowed.some((word) => word.start <= hit.start && hit.end <= word.end),
    ),
  );
}

export type UsernameRejection =
  | "too_short"
  | "too_long"
  | "bad_characters"
  | "must_start_with_letter"
  | "bad_underscore"
  | "reserved";

export type UsernameResult =
  | { ok: true; username: string; usernameKey: string }
  | { ok: false; reason: UsernameRejection };

export function validateUsername(input: string): UsernameResult {
  const username = input.normalize("NFKC").trim();
  if (!/^[\x00-\x7f]*$/.test(username) || !/^[A-Za-z0-9_]*$/.test(username)) {
    return { ok: false, reason: "bad_characters" };
  }
  if (username.length < USERNAME_MIN_LENGTH) return { ok: false, reason: "too_short" };
  if (username.length > USERNAME_MAX_LENGTH) return { ok: false, reason: "too_long" };
  if (!/^[A-Za-z]/.test(username)) return { ok: false, reason: "must_start_with_letter" };
  if (username.includes("__") || username.endsWith("_")) {
    return { ok: false, reason: "bad_underscore" };
  }
  const usernameKey = username.toLowerCase();
  if (hasReservedFragment(usernameKey)) {
    return { ok: false, reason: "reserved" };
  }
  return { ok: true, username, usernameKey };
}

export const USERNAME_RULES_TEXT =
  "Use 3 to 16 letters, numbers or single underscores, starting with a letter and not ending with an underscore.";

const REASON_TEXT: Record<UsernameRejection, string> = {
  too_short: "Usernames need at least 3 characters.",
  too_long: "Usernames can have at most 16 characters.",
  bad_characters: "Use only English letters, numbers and underscores.",
  must_start_with_letter: "Usernames must start with a letter.",
  bad_underscore: "Use single underscores, and do not end with one.",
  reserved: "That name contains a word we reserve. Please pick another.",
};

export function usernameReasonText(reason: UsernameRejection): string {
  return REASON_TEXT[reason];
}
