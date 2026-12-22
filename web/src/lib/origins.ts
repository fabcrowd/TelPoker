/** A bare http(s) origin from an env value, or null when it is unset. Anything else is a mistake in the hosting settings, so it throws. */
export function parseOrigin(name: string, raw: string | undefined): string | null {
  const value = raw?.trim().replace(/\/$/, "");
  if (!value) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url === null || !/^https?:$/.test(url.protocol) || url.origin !== value) {
    throw new Error(`${name} must be a bare origin such as https://api.example.com, without a path.`);
  }
  return url.origin;
}

// Next.js writes NEXT_PUBLIC_ values into the bundle at build time, and only where the full name is spelled out.

/** Where browsers reach the API when it has an origin of its own, or null in same-origin mode (/api through the rewrite in next.config.ts). */
export const browserApiOrigin = (): string | null => parseOrigin("NEXT_PUBLIC_API_ORIGIN", process.env.NEXT_PUBLIC_API_ORIGIN);

/** This site's own public address, for absolute links in metadata. */
export const siteOrigin = (): string | null => parseOrigin("NEXT_PUBLIC_SITE_ORIGIN", process.env.NEXT_PUBLIC_SITE_ORIGIN);
