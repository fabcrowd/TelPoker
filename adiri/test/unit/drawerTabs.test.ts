import type { Page } from "@playwright/test";
import { describe, expect, it } from "vitest";
import { ensureDrawerClosed, ensureDrawerOpen, openDrawerTab } from "../../src/table/browser/drawer.js";
import { DRAWER_CONTROL_IDS, TOP_CONTROL_IDS } from "../../src/table/browser/layoutCheck.js";
import { layoutProblemsOf } from "../../src/table/browser/layoutGeometry.js";

/** The page's drawer: one open flag, one tab; the bar's button is the cashier's, so it reads expanded only on that tab. */
function fakeDrawer(open: boolean, tab = "cashier") {
  const s = { open, tab, clicks: [] as string[] };
  const press = (id: string): void => {
    s.clicks.push(id);
    if (id === "toggle-drawer") {
      if (s.open && s.tab === "cashier") s.open = false;
      else Object.assign(s, { open: true, tab: "cashier" });
    } else if (id === "drawer-close") s.open = false;
    else if (!s.open) throw new Error(`${id} is hidden`);
    else s.tab = id.replace("drawer-tab-", "");
  };
  const read = (id: string, name: string): string | null => {
    if (id === "toggle-drawer" && name === "aria-expanded") return String(s.open && s.tab === "cashier");
    if (id === "table-drawer" && name === "data-open") return String(s.open);
    if (id.startsWith("drawer-tab-") && name === "aria-selected") return String(id === `drawer-tab-${s.tab}`);
    return null;
  };
  const page = {
    locator: (selector: string) => {
      const id = /data-testid="([^"]+)"/.exec(selector)?.[1] ?? "";
      const at = { first: () => at, click: async () => press(id), getAttribute: async (name: string) => read(id, name) };
      return at;
    },
  } as unknown as Page;
  return { page, s };
}

describe("the drawer's tabs", () => {
  it("opens a closed drawer once and lands on the wanted tab", async () => {
    const { page, s } = fakeDrawer(false);
    await openDrawerTab(page, "receipt");
    expect(s).toMatchObject({ open: true, tab: "receipt", clicks: ["toggle-drawer", "drawer-tab-receipt"] });
  });

  it("clicks nothing when the wanted tab already shows", async () => {
    const { page, s } = fakeDrawer(true, "help");
    await openDrawerTab(page, "help");
    expect(s.clicks).toEqual([]);
  });

  it("closes a drawer the runner opened, also from another tab than the cashier", async () => {
    const { page, s } = fakeDrawer(false);
    await openDrawerTab(page, "receipt");
    await ensureDrawerClosed(page);
    expect(s.open).toBe(false);
    expect(s.clicks.at(-1)).toBe("drawer-close");
  });

  it("leaves a drawer open that the page opened by itself, also after the runner changed its tab", async () => {
    const { page, s } = fakeDrawer(true);
    await openDrawerTab(page, "receipt");
    await ensureDrawerOpen(page);
    await ensureDrawerClosed(page);
    expect(s).toMatchObject({ open: true, tab: "cashier" });
  });
});

describe("the bar and the drawer in the layout check", () => {
  it("measures the ids the page has now", () => {
    expect(TOP_CONTROL_IDS).toEqual(["back-link", "table-meta-head", "header-account", "header-sign-in", "mute-toggle", "how-it-works", "testnet-banner", "connection-state", "toggle-drawer", "open-chat", "open-settings", "leave-table"]);
    expect(DRAWER_CONTROL_IDS).toEqual(["drawer-tab-cashier", "drawer-tab-chat", "drawer-tab-receipt", "drawer-tab-votes", "drawer-tab-settings", "drawer-tab-help", "drawer-close"]);
  });

  it("catches two drawer controls that overlap", () => {
    const view = { x: 0, y: 0, w: 1440, h: 900 };
    const at = (id: string, x: number) => ({ id, groups: ["drawer-control"], rect: { x, y: 60, w: 60, h: 44 } });
    expect(layoutProblemsOf([at("drawer-tab-help", 1000), at("drawer-close", 1050)], null, view, "t").map((p) => p.rule)).toEqual(["drawer tabs overlap"]);
    expect(layoutProblemsOf([at("drawer-tab-help", 1000), at("drawer-close", 1061)], null, view, "t")).toEqual([]);
  });
});
