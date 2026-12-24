import type { NextConfig } from "next";
import { browserApiOrigin, siteOrigin } from "./src/lib/origins";
import { FIXED_HEADERS } from "./src/lib/securityHeaders";

const apiOrigin = process.env.API_ORIGIN ?? "http://localhost:4000";
// Reading both here makes a mistyped value fail the build and not the site.
const isHosted = browserApiOrigin() !== null;
siteOrigin();

const nextConfig: NextConfig = {
  // The app never uses next/image, and Next would otherwise resize and cache any local path at /_next/image for anyone who asks.
  images: { unoptimized: true },
  // Without NEXT_PUBLIC_API_ORIGIN the browser talks to this origin only; the httpOnly session cookie is set by the API server.
  async rewrites() {
    // The operator's dashboard runs on the API host and asks for its password itself (docs/LAUNCH.md section 9).
    const admin = { source: "/admin/:path*", destination: `${apiOrigin}/admin/:path*` };
    return isHosted ? [admin] : [{ source: "/api/:path*", destination: `${apiOrigin}/api/:path*` }];
  },
  async headers() {
    return isHosted ? [{ source: "/:path*", headers: Object.entries(FIXED_HEADERS).map(([key, value]) => ({ key, value })) }] : [];
  },
};

export default nextConfig;
