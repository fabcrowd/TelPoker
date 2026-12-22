import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { RESULTS_ROOT } from "../../results.js";
import type { Mode } from "../../mode.js";

/** Screenshots of every page at each milestone, under results/<mode>/shots/. */
export class Shots {
  readonly dir: string;
  private count = 0;

  constructor(mode: Mode, root: string = RESULTS_ROOT) {
    this.dir = join(root, mode, "shots");
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
  }

  get written(): number {
    return this.count;
  }

  /** Files of this run, as listed on disk. */
  files(): string[] {
    return readdirSync(this.dir).filter((f) => f.endsWith(".png"));
  }

  async take(milestone: string, pages: readonly { name: string; page: Page }[]): Promise<void> {
    await Promise.all(
      pages.map(async ({ name, page }) => {
        try {
          await page.screenshot({ path: join(this.dir, `${milestone}-${name}.png`), fullPage: true });
          this.count += 1;
        } catch {
          // A closed page has nothing left to show; the milestone count in the report tells.
        }
      }),
    );
  }
}
