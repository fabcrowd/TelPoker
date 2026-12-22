import type { MetadataRoute } from "next";
import { siteOrigin } from "../lib/origins";
import { INDEXED_PATHS } from "../lib/site";

/** Empty without NEXT_PUBLIC_SITE_ORIGIN: a sitemap needs absolute addresses. */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin();
  return origin === null ? [] : INDEXED_PATHS.map((path) => ({ url: `${origin}${path}` }));
}
