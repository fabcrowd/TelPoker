import { ADIRI_FAUCET_URL } from "@telcoinpoker/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NewHere } from "./NewHere";

afterEach(cleanup);
const block = () => screen.queryByTestId("new-here") as HTMLDetailsElement | null;

describe("NewHere", () => {
  it("gives a visitor three steps, with the faucet of the shared preset", () => {
    render(<NewHere chainId={2017} open />);
    expect(block()?.open).toBe(true);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("link", { name: /faucet/i }).getAttribute("href")).toBe(ADIRI_FAUCET_URL);
  });

  it("starts closed for a player who is signed in", () => {
    render(<NewHere chainId={2017} open={false} />);
    expect(block()?.open).toBe(false);
  });

  it("shows while the chain is unknown, and never offers test TEL on another chain", () => {
    render(<NewHere chainId={null} open />);
    expect(block()).not.toBeNull();
    cleanup();
    render(<NewHere chainId={731} open />);
    expect(block()).toBeNull();
  });
});
