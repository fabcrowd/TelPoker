// Draws the raster brand files from public/favicon.svg: public/og.png, the picture of a shared link (the mark hangs in brass as the lamp over the felt),
// and the app icons in public/icons/. Run it from web/ after a change to the mark: node scripts/og-image.mjs
// It needs Chrome, like the end-to-end tests, and no server.
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const WIDTH = 1200;
const HEIGHT = 630;
const publicFile = (path) => fileURLToPath(new URL(`../public/${path}`, import.meta.url));
const fontFile = createRequire(import.meta.url).resolve("@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2");
const font = readFileSync(fontFile).toString("base64");
const [SHADE, LIGHT] = [...readFileSync(publicFile("favicon.svg"), "utf8").matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
if (!SHADE || !LIGHT) throw new Error("public/favicon.svg must hold the two paths of the mark.");

const SPADE = "M12 2C12 2 3 9.6 3 14.3 3 17 5.1 19 7.6 19c1.5 0 2.8-.7 3.6-1.8L9.8 22h4.4l-1.4-4.8c.8 1.1 2.1 1.8 3.6 1.8 2.5 0 4.6-2 4.6-4.7C21 9.6 12 2 12 2z";
const HEART = "M12 21C12 21 3 14.4 3 8.6 3 5.5 5.3 3.4 8 3.4c1.7 0 3.2.9 4 2.3.8-1.4 2.3-2.3 4-2.3 2.7 0 5 2.1 5 5.2C21 14.4 12 21 12 21z";

// In brass the mark is the lamp of the shared picture; the app icons show it in the ink of the text, like the site's header.
const lamp = `<path fill="#e9b44c" d="${SHADE}"/><path fill="#f6d48a" d="${LIGHT}"/>`;
const mark = `<path fill="#f2f5f7" d="${SHADE}${LIGHT}"/>`;
const card = (x, turn, rank, suit, color) => `
  <g transform="translate(${x} 402) rotate(${turn} 56 78)" fill="${color}">
    <rect width="112" height="156" rx="11" fill="#fbfaf6"/>
    <text x="13" y="54" font-size="52" font-weight="800">${rank}</text>
    <path transform="translate(42 82) scale(2.6)" d="${suit}"/>
  </g>`;

// Colours are the tokens of src/app/globals.css.
const shareImage = `<!doctype html><style>
  @font-face { font-family: Archivo; src: url(data:font/woff2;base64,${font}); font-weight: 100 900; font-stretch: 62% 125%; }
  * { box-sizing: border-box; margin: 0; }
  body { position: relative; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; font-family: Archivo; color: #f2f5f7; background: #0b0f12; }
  .scene { position: absolute; inset: 0; }
  .words { position: absolute; left: 72px; top: 214px; }
  h1 { font-size: 70px; line-height: 1; font-weight: 560; font-stretch: 116%; letter-spacing: -0.012em; }
  h1 b { font-weight: 820; }
  p { margin-top: 28px; font-size: 32px; line-height: 40px; font-weight: 500; color: #b9c5cc; }
  p + p { margin-top: 10px; color: #f2c14e; font-size: 26px; font-weight: 600; }
</style>
<svg class="scene" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6d48a" stop-opacity=".34"/><stop offset="1" stop-color="#f6d48a" stop-opacity=".03"/></linearGradient>
    <radialGradient id="felt" cx=".5" cy=".42" r=".55"><stop offset="0" stop-color="#24808a"/><stop offset=".52" stop-color="#17636c"/><stop offset="1" stop-color="#0c3d45"/></radialGradient>
  </defs>
  <ellipse cx="900" cy="500" rx="386" ry="150" fill="#150f0c"/>
  <ellipse cx="900" cy="490" rx="386" ry="150" fill="#251a15" stroke="#3d2c22" stroke-width="2"/>
  <ellipse cx="900" cy="490" rx="366" ry="134" fill="none" stroke="#c9963a" stroke-width="2"/>
  <ellipse cx="900" cy="490" rx="350" ry="122" fill="url(#felt)"/>
  <path d="M858 248h84L1140 490A240 84 0 0 1 660 490Z" fill="url(#beam)"/>
  ${card(794, -7, "A", SPADE, "#14181b")}${card(898, 6, "K", HEART, "#d62f3a")}
  <path d="M900 0V60" stroke="#8f6a26" stroke-width="4"/>
  <g transform="translate(788 38) scale(3.5)">${lamp}</g>
</svg>
<div class="words"><h1>Telcoin<b>Poker</b></h1><p>No-limit hold’em on the Adiri testnet</p><p>Test TEL has no value.</p></div>`;

// The system rounds the corners of these icons itself, so the ground fills the square. A maskable icon may lose all outside its middle 80%.
const icon = (px, scale) => `<!doctype html><style>* { margin: 0; } svg { display: block; background: #0b0f12; }</style>
<svg width="${px}" height="${px}" viewBox="0 0 64 64"><g transform="translate(32 32) scale(${scale}) translate(-32 -32)">${mark}</g></svg>`;

// The mark is 56 of the 64 units. At 0.76 it leaves a quarter of its own height clear on every side, the clear space of the brand guide.
const ICON_SCALE = 0.76;
const FILES = [
  { path: "og.png", width: WIDTH, height: HEIGHT, html: shareImage },
  { path: "icons/apple-touch-icon.png", width: 180, height: 180, html: icon(180, ICON_SCALE) },
  { path: "icons/icon-192.png", width: 192, height: 192, html: icon(192, ICON_SCALE) },
  { path: "icons/icon-512.png", width: 512, height: 512, html: icon(512, ICON_SCALE) },
  { path: "icons/icon-maskable-512.png", width: 512, height: 512, html: icon(512, 0.64) },
];

mkdirSync(publicFile("icons"), { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const { path, width, height, html } of FILES) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: publicFile(path) });
    await page.close();
  }
} finally {
  await browser.close();
}
