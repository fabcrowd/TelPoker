import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GROUND_COLOR, OG_IMAGE, siteMetadata } from "../lib/site";
import { MARK_LIGHT, MARK_SHADE } from "./BrandMark";
import manifest from "./manifest";
import robots from "./robots";
import sitemap from "./sitemap";

afterEach(() => vi.unstubAllEnvs());
const ORIGIN = "https://site.example";
const publicFile = (path: string): string => resolve(process.cwd(), "public", path.slice(1));

/** The size a PNG states in its header, as the manifest writes sizes. */
function pngSize(path: string): string {
  const png = readFileSync(publicFile(path));
  return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
}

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
    expect(pngSize(OG_IMAGE.url)).toBe(`${OG_IMAGE.width}x${OG_IMAGE.height}`);
  });
});

describe("robots, sitemap and manifest", () => {
  it("keep the private pages out and point at the sitemap", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", ORIGIN);
    expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/", disallow: ["/account", "/welcome"] }, sitemap: `${ORIGIN}/sitemap.xml` });
    expect(sitemap().map((entry) => entry.url)).toEqual(["/", "/leaderboard", "/help", "/about", "/terms"].map((path) => ORIGIN + path));
  });

  it("invent no address when the site origin is not set", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "");
    expect(robots().sitemap).toBeUndefined();
    expect(sitemap()).toEqual([]);
  });

  it("use icons that exist, at the sizes they state, with a maskable one", () => {
    const [favicon, ...pngs] = manifest().icons ?? [];
    expect(favicon?.src).toBe("/favicon.svg");
    expect(pngs.length).toBeGreaterThan(0);
    for (const { src, sizes } of pngs) expect(pngSize(src), src).toBe(sizes);
    expect(pngs.some((icon) => icon.purpose === "maskable")).toBe(true);
    expect(siteMetadata().icons).toMatchObject({ icon: "/favicon.svg", apple: { url: "/icons/apple-touch-icon.png", sizes: pngSize("/icons/apple-touch-icon.png") } });
  });

  it("draw the favicon and the nine logo files with the two paths of the header's mark, each in its coloring", () => {
    const logo = (name: string): string => resolve(process.cwd(), "../docs/design/brand", name);
    const mark = (body: string, light: string): string => `<path fill="${body}" d="${MARK_SHADE}"/><path fill="${light}" d="${MARK_LIGHT}"/>`;
    const colorings = { "brass-on-ink": mark("#e9b44c", "#f6d48a"), "one-color-light": mark("#f2f5f7", "#f2f5f7"), "one-color-dark": mark("#0b0f12", "#0b0f12") };
    const files: [string, string, number][] = [[publicFile("/favicon.svg"), colorings["one-color-light"], 2]];
    for (const [coloring, drawing] of Object.entries(colorings)) {
      files.push([logo(`mark-${coloring}.svg`), drawing, 2]);
      // A lockup adds one path: the name, drawn as outlines.
      for (const form of ["horizontal", "stacked"]) files.push([logo(`lockup-${form}-${coloring}.svg`), drawing, 3]);
    }
    for (const [file, drawing, paths] of files) {
      const svg = readFileSync(file, "utf8");
      expect(svg, file).toContain(drawing);
      expect(svg.match(/<path /g), file).toHaveLength(paths);
    }
  });

  it("take the page's ground as their colour", () => {
    expect(readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8")).toContain(`--ink-900: ${GROUND_COLOR};`);
    expect(manifest()).toMatchObject({ background_color: GROUND_COLOR, theme_color: GROUND_COLOR });
  });
});
