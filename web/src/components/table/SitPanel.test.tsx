import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { SitPanel } from "./SitPanel";

afterEach(cleanup);

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open ? <SitPanel seat={1} rules={tableState().rules} lobby={null} onConfirm={() => {}} onCancel={() => setOpen(false)} onOpenCashier={() => {}} /> : null}
    </>
  );
}

function open(): HTMLElement {
  render(<Page />);
  const opener = screen.getByText("Open");
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

describe("the buy-in sheet's focus", () => {
  it("moves into the sheet when it opens", () => {
    open();
    expect(document.activeElement).toBe(screen.getByTestId("sit-amount"));
  });

  it("stays inside on Tab in both directions", () => {
    open();
    const first = screen.getByTestId("sit-amount");
    const last = screen.getByText("Cancel");
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("comes back inside when focus was lost to the page", () => {
    open();
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByTestId("sit-amount"));
  });

  it("closes on Escape and gives focus back to the opener", () => {
    const opener = open();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("sit-panel")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
