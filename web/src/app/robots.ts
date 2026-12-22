import type { MetadataRoute } from "next";
import { siteOrigin } from "../lib/origins";

export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/account", "/welcome"] },
    ...(origin === null ? {} : { sitemap: `${origin}/sitemap.xml` }),
  };
}
