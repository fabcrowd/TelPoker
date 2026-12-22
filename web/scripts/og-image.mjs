// Draws public/og.png, the picture of a shared link: the lamp over the felt, two cards and the name. Run it from web/ after a change:
// node scripts/og-image.mjs (needs Chrome, like the end-to-end tests).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const WIDTH = 1200;
const HEIGHT = 630;
const out = fileURLToPath(new URL("../public/og.png", import.meta.url));
const fontFile = createRequire(import.meta.url).resolve("@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2");
const font = readFileSync(fontFile).toString("base64");
const SPADE = "M12 2C12 2 3 9.6 3 14.3 3 17 5.1 19 7.6 19c1.5 0 2.8-.7 3.6-1.8L9.8 22h4.4l-1.4-4.8c.8 1.1 2.1 1.8 3.6 1.8 2.5 0 4.6-2 4.6-4.7C21 9.6 12 2 12 2z";
const HEART = "M12 21C12 21 3 14.4 3 8.6 3 5.5 5.3 3.4 8 3.4c1.7 0 3.2.9 4 2.3.8-1.4 2.3-2.3 4-2.3 2.7 0 5 2.1 5 5.2C21 14.4 12 21 12 21z";

const card = (rank, suit, color, turn) => `
  <div class="card" style="color:${color};rotate:${turn}deg"><b>${rank}</b><svg viewBox="0 0 24 24"><path fill="currentColor" d="${suit}"/></svg></div>`;

// Colours are the tokens of src/app/globals.css.
const html = `<!doctype html><style>
  @font-face { font-family: Archivo; src: url(data:font/woff2;base64,${font}); font-weight: 100 900; font-stretch: 62% 125%; }
  * { box-sizing: border-box; margin: 0; }
  body { position: relative; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; font-family: Archivo; color: #f2f5f7;
    background: radial-gradient(ellipse 60% 75% at 74% 42%, #1d2422, #0b0f12 78%); }
  .felt { position: absolute; left: 610px; top: 120px; width: 760px; height: 400px; border-radius: 999px; border: 18px solid #251a15;
    background: radial-gradient(ellipse 72% 62% at 42% 40%, #24808a 0%, #17636c 52%, #0c3d45 100%);
    box-shadow: 0 0 0 2px #3d2c22, inset 0 0 0 4px rgba(0,0,0,.4), 0 24px 60px rgba(0,0,0,.6); }
  .cards { position: absolute; left: 760px; top: 188px; display: flex; gap: 10px; }
  .card { width: 178px; height: 250px; padding: 14px 18px; border-radius: 18px; background: #fbfaf6; box-shadow: 0 16px 36px rgba(0,0,0,.5); }
  .card b { display: block; font-size: 84px; line-height: 1; font-weight: 800; }
  .card svg { display: block; width: 104px; margin: 14px 0 0 auto; }
  .words { position: absolute; left: 72px; top: 196px; width: 560px; }
  h1 { font-size: 66px; line-height: 1; font-weight: 800; font-stretch: 112%; color: #f6d48a; }
  p { margin-top: 26px; font-size: 34px; line-height: 1.3; font-weight: 600; }
  p + p { margin-top: 18px; font-size: 26px; font-weight: 500; color: #b9c5cc; }
</style>
<div class="felt"></div>
<div class="cards">${card("A", SPADE, "#14181b", -5)}${card("K", HEART, "#d62f3a", 6)}</div>
<div class="words"><h1>TelcoinPoker</h1><p>Hold’em on the Adiri testnet</p><p>Test TEL has no value.</p></div>`;

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out });
} finally {
  await browser.close();
}
