import type { Locator, Page } from "@playwright/test";

/** The phone the runs open: a Playwright browser context with touch. */
export const PHONE_CONTEXT = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true } as const;
export const PHONE_SPECTATOR = "phone-spectator";
/** The same phone on its side, for a second watching page. */
export const PHONE_LANDSCAPE_CONTEXT = { ...PHONE_CONTEXT, viewport: { width: 844, height: 390 } } as const;
export const PHONE_LANDSCAPE_SPECTATOR = "phone-spectator-landscape";
/** The open table's bot that plays on the phone. Not player0: the film follows that one at a desktop size. */
export const PHONE_BOT_INDEX = 1;

const phonePages = new WeakSet<Page>();
export const markPhone = (page: Page): void => void phonePages.add(page);
export const isPhone = (page: Page): boolean => phonePages.has(page);

/** Presses a control the way the page's user would: a tap on a phone page, a click on any other. */
export const press = (page: Page, target: Locator, options: { timeout?: number } = {}): Promise<void> => (isPhone(page) ? target.tap(options) : target.click(options));

const MAX_FAILED_TAPS = 3;

/** Whether a control of the phone's action area took a tap once in the run. A try that failed because the control had left the page does not count. */
export class TapProof {
  done = false;
  private failures = 0;

  constructor(readonly control: string) {}

  get wanted(): boolean {
    return !this.done && this.failures < MAX_FAILED_TAPS;
  }

  get failed(): boolean {
    return !this.done && this.failures >= MAX_FAILED_TAPS;
  }

  async attempt(tap: () => Promise<unknown>, stillThere: () => Promise<boolean>): Promise<boolean> {
    try {
      await tap();
      this.done = true;
    } catch {
      if (await stillThere().catch(() => false)) this.failures += 1;
    }
    return this.done;
  }
}
