// One full-page picture per step, as evidence of what the browser showed. A picture that fails never fails the run.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";

const SHOT_MS = 15_000;

export type Shoot = (name: string, page: Page) => Promise<void>;

/** Empties `dir`, so it holds the pictures of this run only. */
export function screenshotter(dir: string, print: (line: string) => void): Shoot {
  try {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    print(`screenshots: ${dir} could not be emptied: ${firstLine(error)}`);
  }
  return async (name, page) => {
    try {
      await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true, timeout: SHOT_MS });
    } catch (error) {
      print(`screenshot ${name} failed: ${firstLine(error)}`);
    }
  };
}

const firstLine = (e: unknown): string => (e instanceof Error ? (e.message.split("\n")[0] ?? "error") : String(e));
