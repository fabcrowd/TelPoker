import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Drawer, type DrawerTab } from "./Drawer";

afterEach(cleanup);

const panels = { cashier: <p>money</p>, receipt: <p>cards</p>, settings: <p>felt</p>, help: <p>exits</p> };

function Host({ onClose = () => undefined, open = true }: { onClose?: () => void; open?: boolean }) {
  const [tab, setTab] = useState<DrawerTab>("cashier");
  return <Drawer open={open} tab={tab} onTab={setTab} onClose={onClose} panels={panels} />;
}

const selected = (): string[] => screen.getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.textContent ?? "");

describe("Drawer", () => {
  it("is a tab list with one visible panel, each tied to its tab", () => {
    render(<Host />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Cashier", "Receipt", "Settings", "Help"]);
    expect(selected()).toEqual(["Cashier"]);
    const panel = screen.getByRole("tabpanel");
    expect(panel.textContent).toBe("money");
    expect(panel.getAttribute("aria-labelledby")).toBe(screen.getByRole("tab", { name: "Cashier" }).id);
    expect(screen.getByRole("tab", { name: "Cashier" }).getAttribute("aria-controls")).toBe(panel.id);
  });

  it("switches on a click and keeps the other panels mounted, so typed amounts and verdicts survive", () => {
    render(<Host />);
    fireEvent.click(screen.getByTestId("drawer-tab-receipt"));
    expect(screen.getByRole("tabpanel").textContent).toBe("cards");
    expect(screen.getByTestId("drawer-panel-cashier").hidden).toBe(true);
    expect(screen.getByTestId("drawer-panel-cashier").textContent).toBe("money");
  });

  it("moves with the arrow keys, Home and End, wraps around, and has one tab stop", () => {
    render(<Host />);
    const press = (key: string): void => void fireEvent.keyDown(document.activeElement ?? document.body, { key });
    screen.getByTestId("drawer-tab-cashier").focus();
    press("ArrowLeft");
    expect(selected()).toEqual(["Help"]);
    expect(document.activeElement).toBe(screen.getByTestId("drawer-tab-help"));
    press("ArrowRight");
    expect(selected()).toEqual(["Cashier"]);
    press("End");
    expect(selected()).toEqual(["Help"]);
    press("Home");
    expect(selected()).toEqual(["Cashier"]);
    expect(screen.getAllByRole("tab").map((t) => t.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  it("closes with its button and with Escape", () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.keyDown(screen.getByTestId("drawer-tab-cashier"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("shares the grid's first column with the room on a narrow window, so it never pushes the table aside", () => {
    // jsdom lays nothing out, so the two rules are read from the file.
    const css = readFileSync("src/components/table/Table.module.css", "utf8");
    const narrow = /@media \(max-width: 1100px\) \{\r?\n  \/\* The drawer fills[\s\S]*?\r?\n\}/.exec(css)?.[0] ?? "";
    expect(narrow).toMatch(/^  \.main \{[^}]*grid-column: 1;/m);
    expect(narrow).toMatch(/^  \.drawer \{[^}]*grid-column: 1;/m);
  });
});
