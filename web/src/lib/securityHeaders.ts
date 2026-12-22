/**
 * The security headers that are the same for every response. next.config.ts sends them with the rendered pages, and netlify.toml repeats
 * them for static files, which Netlify serves without asking Next.js (a test keeps the two equal). The page policy is in csp.ts.
 */
export const FIXED_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
} as const;
