import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseSettings, useTableSettings } from "../../lib/table/settings";
import { MuteButton, useMuted } from "./MuteButton";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const STORED = "tp-table-settings";
const useBoth = () => {
  const { settings, update } = useTableSettings();
  return { settings, ...useMuted(settings, update) };
};

describe("mute", () => {
  it("reads the stored value and is off by default", () => {
    expect(DEFAULT_SETTINGS.muted).toBe(false);
    expect(parseSettings(JSON.stringify({ muted: true })).muted).toBe(true);
    expect(parseSettings(JSON.stringify({ muted: "yes" })).muted).toBe(false);
  });

  it("M mutes and unmutes, and the choice is stored with the other settings", () => {
    localStorage.setItem(STORED, JSON.stringify({ sound: true, felt: "wine" }));
    const { result } = renderHook(useBoth);
    expect(result.current.muted).toBe(false);
    fireEvent.keyDown(window, { key: "m" });
    expect(result.current.muted).toBe(true);
    expect(JSON.parse(localStorage.getItem(STORED)!)).toMatchObject({ muted: true, sound: true, felt: "wine" });
    fireEvent.keyDown(window, { key: "M" });
    expect(result.current.muted).toBe(false);
  });

  it("shows muted while the sound setting is off, and unmuting turns sound on", () => {
    const { result } = renderHook(useBoth);
    expect(result.current.muted).toBe(true);
    act(() => result.current.toggleMuted());
    expect(result.current.settings).toMatchObject({ sound: true, muted: false });
  });

  it("ignores M in a text field, on key repeat and with a modifier", () => {
    localStorage.setItem(STORED, JSON.stringify({ sound: true }));
    const { result } = renderHook(useBoth);
    render(<input aria-label="amount" />);
    fireEvent.keyDown(screen.getByLabelText("amount"), { key: "m" });
    fireEvent.keyDown(window, { key: "m", repeat: true });
    fireEvent.keyDown(window, { key: "m", ctrlKey: true });
    expect(result.current.muted).toBe(false);
  });

  it("the button says what a press does", () => {
    let presses = 0;
    const { rerender } = render(<MuteButton muted={false} onToggle={() => { presses += 1; }} />);
    const button = screen.getByRole("button", { name: "Mute sounds" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.querySelector("svg")).not.toBeNull();
    fireEvent.click(button);
    expect(presses).toBe(1);
    rerender(<MuteButton muted onToggle={() => {}} />);
    expect(screen.getByRole("button", { name: "Unmute sounds" }).getAttribute("aria-pressed")).toBe("true");
  });
});
