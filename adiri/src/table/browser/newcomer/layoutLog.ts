import type { Page } from "@playwright/test";
import { checkLayout } from "../layoutCheck.js";
import { dedupeProblems, layoutReport, READING_GAP_MS, stableProblems, type LayoutProblem } from "../layoutGeometry.js";
import { checkLobbyLayout } from "./lobbyLayout.js";

export interface NamedPage {
  name: string;
  page: Page;
}

/** Collects the layout problems of the run, and which pages were really measured, so a page cannot pass by not being looked at. */
export class LayoutLog {
  readonly problems: LayoutProblem[] = [];
  readonly measured = new Set<string>();
  /** The pages that show the table with bots; set once they are open. */
  tablePages: NamedPage[] = [];

  async lobby(target: NamedPage, moment: string): Promise<void> {
    this.add(await checkLobbyLayout(target.page, moment, target.name));
    this.measured.add(`lobby ${target.name}`);
  }

  /** Two readings, READING_GAP_MS apart: an overlap that lasts one of them is motion, not layout. */
  async table(moment: string): Promise<void> {
    const read = async (): Promise<LayoutProblem[]> =>
      (await Promise.all(this.tablePages.map((p) => checkLayout(p.page, moment, p.name, () => this.measured.add(`table ${p.name}`))))).flat();
    const first = await read();
    if (first.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, READING_GAP_MS));
    this.add(stableProblems(first, await read()));
  }

  /** One player's page at one moment, by the same two-reading rule. */
  async page(target: NamedPage, moment: string): Promise<void> {
    const read = (): Promise<LayoutProblem[]> => checkLayout(target.page, moment, target.name, () => this.measured.add(`table ${target.name}`));
    const first = await read();
    if (first.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, READING_GAP_MS));
    this.add(stableProblems(first, await read()));
  }

  private add(found: LayoutProblem[]): void {
    this.problems.push(...dedupeProblems(this.problems, found));
  }

  report(): string[] {
    return layoutReport(this.problems);
  }
}
