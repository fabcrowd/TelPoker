import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { USERNAME_MAX_LENGTH } from "@telcoinpoker/shared";
import { GROUND_COLOR, INDEXED_PATHS, OG_IMAGE, PAGE_DESCRIPTIONS, playerDescription, PRACTICE_DESCRIPTION, PRACTICE_TITLE, siteMetadata, tableDescription } from "../lib/site";
import { metadata as about } from "./about/page";
import { MARK_LIGHT, MARK_SHADE } from "./BrandMark";
import { metadata as help } from "./help/page";
import { metadata as handCheck } from "./how-a-hand-is-checked/page";
import { metadata as leaderboard } from "./leaderboard/page";
import { metadata as learn } from "./learn/page";
import { metadata as login } from "./login/page";
import { metadata as notFound } from "./not-found";
import { metadata as home } from "./page";
import { generateMetadata as playerMetadata } from "./players/[username]/page";
import { generateMetadata as tableMetadata } from "./table/[id]/page";
import { metadata as terms } from "./terms/page";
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

describe("the description of each page", () => {
  const PINNED = {
    home: "No-limit hold'em on Telcoin's Adiri test network. Play with free chips that have no value. Blinds, bets, deals and results are transactions on chain.",
    leaderboard: "Player rankings on the TelcoinPoker test network by winnings, big blinds per 100 hands and hands played. Chips are free and have no value.",
    help: "Check your wallet, network and balances, and read the common questions about playing on TelcoinPoker's test network.",
    learn: "No-limit hold'em in two minutes: how a hand goes, your moves, which hand wins, and the words you will meet at the table.",
    about: "What TelcoinPoker is, how a hand works on chain, what chips on the test network are, and what you have to trust the operator with.",
    terms: "The terms for using the TelcoinPoker testnet: test tokens only, no warranty, public hand data, and balances that can be lost.",
    login: "Sign in to TelcoinPoker with your wallet to get a seat on the test network. One signature opens your account, with no password and no transaction.",
    handCheck: "What the contract decides in a hand on the Adiri test network, what the operator can and cannot do, and how to check a hand yourself.",
    notFound: "There is no page at this address. TelcoinPoker is a no-limit hold'em room on the Adiri test network, played with free chips that have no value.",
  };
  const TABLE = "Table 2 on TelcoinPoker: no-limit hold'em on the Adiri test network. Watch the hand in play, or sit down with free chips that have no value.";
  const playerText = (name: string): string =>
    `${name}'s profile on TelcoinPoker: hands played and results at no-limit hold'em on the Adiri test network, where chips have no value.`;
  const PRACTICE = "Practice no-limit hold'em against computer players with no wallet and nothing at stake. A way to learn the game before you sit at a table.";

  const fits = (text: string): void => {
    expect(text.length, text).toBeGreaterThanOrEqual(110);
    expect(text.length, text).toBeLessThanOrEqual(160);
    expect(text).not.toMatch(/real money|provably|win cash|trustless|licen[cs]e/i);
  };

  it("is pinned, its own, and 110 to 160 characters long", () => {
    expect(PAGE_DESCRIPTIONS).toEqual(PINNED);
    expect(PRACTICE_TITLE).toBe("Practice table");
    expect(PRACTICE_DESCRIPTION).toBe(PRACTICE);
    expect(tableDescription("2")).toBe(TABLE);
    expect(playerDescription("river_rat")).toBe(playerText("river_rat"));
    const all = [...Object.values(PAGE_DESCRIPTIONS), PRACTICE_DESCRIPTION, TABLE, playerDescription("river_rat")];
    all.forEach(fits);
    expect(new Set(all).size).toBe(all.length);
    // The longest table id the route takes, and the shortest and longest username.
    fits(tableDescription("123456789"));
    fits(playerDescription("abc"));
    fits(playerDescription("a".repeat(USERNAME_MAX_LENGTH)));
  });

  it("is what each page's metadata carries", async () => {
    const pages = { home, leaderboard, help, learn, about, terms, login, handCheck, notFound };
    for (const [name, meta] of Object.entries(pages)) expect(meta.description, name).toBe(PINNED[name as keyof typeof PINNED]);
    expect(await tableMetadata({ params: Promise.resolve({ id: "2" }) })).toEqual({ title: "Table 2", description: TABLE });
    expect(await tableMetadata({ params: Promise.resolve({ id: "0" }) })).toEqual({});
    expect(await playerMetadata({ params: Promise.resolve({ username: "river_rat" }) })).toEqual({ title: "river_rat", description: playerText("river_rat") });
  });

  it("is listed for the indexed pages, the practice table among them", () => {
    expect(INDEXED_PATHS).toEqual(["/", "/leaderboard", "/help", "/learn", "/practice", "/about", "/how-a-hand-is-checked", "/terms"]);
  });
});

describe("robots, sitemap and manifest", () => {
  it("keep the private pages out and point at the sitemap", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", ORIGIN);
    expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/", disallow: ["/account", "/welcome"] }, sitemap: `${ORIGIN}/sitemap.xml` });
    expect(sitemap().map((entry) => entry.url)).toEqual(["/", "/leaderboard", "/help", "/learn", "/practice", "/about", "/how-a-hand-is-checked", "/terms"].map((path) => ORIGIN + path));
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
    const files: [string, string, number][] = [[publicFile("/favicon.svg"), colorings["brass-on-ink"], 2]];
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

  it("leave the guide's clear space around the mark in the app icons: a quarter of its height on every side", () => {
    const script = readFileSync(resolve(process.cwd(), "scripts/og-image.mjs"), "utf8");
    const scale = Number(/const ICON_SCALE = ([\d.]+);/.exec(script)?.[1]);
    // The mark is 56 of the icon's 64 units: its margin is (64 - 56 * scale) / 2, and a quarter of its height is 14 * scale.
    expect((64 - 56 * scale) / 2).toBeGreaterThanOrEqual(14 * scale);
    expect(script.match(/icon\(\d+, ICON_SCALE\)/g)).toHaveLength(3);
    // The maskable icon is smaller still, because a mask may cut all outside its middle 80%.
    expect(Number(/icon\(512, (0\.\d+)\)/.exec(script)?.[1])).toBeLessThan(scale);
  });

  it("take the page's ground as their colour", () => {
    expect(readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8")).toContain(`--ink-900: ${GROUND_COLOR};`);
    expect(manifest()).toMatchObject({ background_color: GROUND_COLOR, theme_color: GROUND_COLOR });
  });
});
