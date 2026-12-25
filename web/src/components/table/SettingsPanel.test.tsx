import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { SettingsPanel } from "./SettingsPanel";

afterEach(cleanup);

it("says in the guide's own words that mucked cards do not stay private", () => {
  render(<SettingsPanel settings={DEFAULT_SETTINGS} onChange={() => undefined} wallets={[]} activeRdns={null} onChooseWallet={() => undefined} />);
  expect(document.body.textContent).toContain("Mucked cards stay face down here. Every card becomes public after the hand settles.");
});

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

it("offers auto top up only when the table service holds seats, or to turn it off", () => {
  const show = (autoTopUp: boolean, offered: boolean) =>
    render(<SettingsPanel settings={{ ...DEFAULT_SETTINGS, autoTopUp }} onChange={() => undefined} wallets={[]} activeRdns={null} onChooseWallet={() => undefined} autoTopUpOffered={offered} />);
  const first = show(false, false);
  expect(screen.queryByRole("group", { name: "Auto top up" })).toBeNull();
  first.unmount();
  show(true, false);
  expect(screen.getByRole("group", { name: "Auto top up" })).toBeTruthy();
});

it("offers vibration only where the device can vibrate", () => {
  const onChange = vi.fn();
  const panel = <SettingsPanel settings={DEFAULT_SETTINGS} onChange={onChange} wallets={[]} activeRdns={null} onChooseWallet={() => undefined} />;
  const without = render(panel);
  expect(screen.queryByRole("group", { name: "Vibrate on my turn" })).toBeNull();
  without.unmount();
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: () => true });
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
  try {
    render(panel);
    const group = within(screen.getByRole("group", { name: "Vibrate on my turn" }));
    expect(group.getByRole("button", { name: "On" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(group.getByRole("button", { name: "Off" }));
    expect(onChange).toHaveBeenLastCalledWith({ vibrate: false });
  } finally {
    Reflect.deleteProperty(navigator, "vibrate");
    Reflect.deleteProperty(navigator, "maxTouchPoints");
  }
});

it("offers keeping the screen on only where the browser has a wake lock", () => {
  const onChange = vi.fn();
  const panel = <SettingsPanel settings={DEFAULT_SETTINGS} onChange={onChange} wallets={[]} activeRdns={null} onChooseWallet={() => undefined} />;
  const name = "Keep the screen on while I am seated";
  const without = render(panel);
  expect(screen.queryByRole("group", { name })).toBeNull();
  without.unmount();
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: {} });
  try {
    render(panel);
    const group = within(screen.getByRole("group", { name }));
    expect(group.getByRole("button", { name: "On" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(group.getByRole("button", { name: "Off" }));
    expect(onChange).toHaveBeenLastCalledWith({ keepAwake: false });
  } finally {
    Reflect.deleteProperty(navigator, "wakeLock");
  }
});

it("turns auto top up on and off, off by default", () => {
  const onChange = vi.fn();
  render(<SettingsPanel settings={DEFAULT_SETTINGS} onChange={onChange} wallets={[]} activeRdns={null} onChooseWallet={() => undefined} autoTopUpOffered />);
  const group = within(screen.getByRole("group", { name: "Auto top up" }));
  expect(group.getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(group.getByRole("button", { name: "On" }));
  expect(onChange).toHaveBeenLastCalledWith({ autoTopUp: true });
  fireEvent.click(group.getByRole("button", { name: "Off" }));
  expect(onChange).toHaveBeenLastCalledWith({ autoTopUp: false });
});
