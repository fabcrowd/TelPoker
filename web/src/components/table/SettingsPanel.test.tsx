import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { SettingsPanel } from "./SettingsPanel";

afterEach(cleanup);

it("switches table amounts between TEL and big blinds", () => {
  const onChange = vi.fn();
  render(<SettingsPanel settings={DEFAULT_SETTINGS} onChange={onChange} wallets={[]} activeRdns={null} onChooseWallet={() => undefined} />);
  const group = within(screen.getByRole("group", { name: "Show amounts in big blinds" }));
  expect(group.getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(group.getByRole("button", { name: "On" }));
  expect(onChange).toHaveBeenLastCalledWith({ units: "bb" });
  fireEvent.click(group.getByRole("button", { name: "Off" }));
  expect(onChange).toHaveBeenLastCalledWith({ units: "tel" });
});

it("turns auto top up on and off, off by default", () => {
  const onChange = vi.fn();
  render(<SettingsPanel settings={DEFAULT_SETTINGS} onChange={onChange} wallets={[]} activeRdns={null} onChooseWallet={() => undefined} />);
  const group = within(screen.getByRole("group", { name: "Auto top up" }));
  expect(group.getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(group.getByRole("button", { name: "On" }));
  expect(onChange).toHaveBeenLastCalledWith({ autoTopUp: true });
  fireEvent.click(group.getByRole("button", { name: "Off" }));
  expect(onChange).toHaveBeenLastCalledWith({ autoTopUp: false });
});
