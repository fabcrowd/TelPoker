/**
 * The page to return to after a step such as picking a username: a same-origin path only. Anything else (another site,
 * a protocol-relative "//host", a backslash trick, a control character) falls back to `fallback`.
 */
export function safeNextPath(raw: string | null | undefined, fallback: string): string {
  if (typeof raw !== "string" || raw === "") return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback;
  try {
    const parsed = new URL(raw, "http://same-origin.invalid");
    // Dot segments can leave a path such as "//host", which reads as another site once it is used by itself.
    if (parsed.origin !== "http://same-origin.invalid" || parsed.pathname.startsWith("//")) return fallback;
  } catch {
    return fallback;
  }
  return raw;
}
