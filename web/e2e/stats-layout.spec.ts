import { expect, test } from "@playwright/test";

const SEEDED_NAME = "river_rat";
const LINE_TOLERANCE = 1.3;

test("the Net won value on a public profile renders on one line", async ({ page }) => {
  await page.goto(`/players/${SEEDED_NAME}`);
  const value = page.getByTestId("stat-netWei");
  await expect(value).toHaveText(/TEL$/);
  const { height, lineHeight, fontSize } = await value.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      height: el.getBoundingClientRect().height,
      lineHeight: Number.parseFloat(style.lineHeight),
      fontSize: Number.parseFloat(style.fontSize),
    };
  });
  // "normal" line height parses to NaN: fall back to a generous multiple of the font size.
  const oneLine = Number.isNaN(lineHeight) ? fontSize * 1.5 : lineHeight;
  expect(height).toBeLessThanOrEqual(oneLine * LINE_TOLERANCE);
});
