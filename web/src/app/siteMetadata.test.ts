import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OG_IMAGE, siteMetadata } from "../lib/site";
import manifest from "./manifest";
import robots from "./robots";
import sitemap from "./sitemap";

afterEach(() => vi.unstubAllEnvs());
const ORIGIN = "https://site.example";
const publicFile = (path: string): string => resolve(process.cwd(), "public", path.slice(1));

describe("site metadata", () => {
  it("has a description and one image for Open Graph and Twitter, resolved against the site origin", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", ORIGIN);
    const meta = siteMetadata();
    expect(meta.metadataBase).toEqual(new URL(ORIGIN));
    expect(meta.description).toMatch(/testnet/i);
    expect(meta.openGraph?.images).toEqual([OG_IMAGE]);
    expect(meta.twitter).toMatchObject({ card: "summary_large_image", images: [OG_IMAGE] });
  });

  it("has no base without the site origin", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "");
    expect(siteMetadata().metadataBase).toBeUndefined();
  });

  it("claims no licence, regulator, age check or fairness proof", () => {
    expect(JSON.stringify([siteMetadata(), manifest()])).not.toMatch(/licen[cs]e|18\+|regulat|verif|provably|trustless|real money/i);
  });

  it("names an image file of the stated size", () => {
    const png = readFileSync(publicFile(OG_IMAGE.url));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([OG_IMAGE.width, OG_IMAGE.height]);
  });
});

describe("robots, sitemap and manifest", () => {
  it("keep the private pages out and point at the sitemap", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", ORIGIN);
    expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/", disallow: ["/account", "/welcome"] }, sitemap: `${ORIGIN}/sitemap.xml` });
    expect(sitemap().map((entry) => entry.url)).toEqual(["/", "/leaderboard", "/about", "/terms"].map((path) => ORIGIN + path));
  });

  it("invent no address when the site origin is not set", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "");
    expect(robots().sitemap).toBeUndefined();
    expect(sitemap()).toEqual([]);
  });

  it("use the favicon that exists", () => {
    const icon = manifest().icons?.[0]?.src ?? "";
    expect(icon).toBe("/favicon.svg");
    expect(existsSync(publicFile(icon))).toBe(true);
  });
});
