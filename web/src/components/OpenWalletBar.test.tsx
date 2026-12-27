import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenWalletBar } from "./OpenWalletBar";

const store = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let link: string | null = null;
  return {
    pendingAppLink: () => link,
    watchAppLink: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set: (next: string | null) => {
      link = next;
      listeners.forEach((listener) => listener());
    },
  };
});
vi.mock("../lib/remoteWallet", () => store);

afterEach(() => {
  cleanup();
  store.set(null);
});

describe("the bar that opens MetaMask to approve", () => {
  it("is an empty status until a request waits, then one link with that exact address", () => {
    render(<OpenWalletBar />);
    expect(screen.getByRole("status").textContent).toBe("");
    act(() => store.set("metamask://connect/mwp?id=s1"));
    expect(screen.getByRole("link", { name: "Open MetaMask to approve" }).getAttribute("href")).toBe("metamask://connect/mwp?id=s1");
    expect(screen.getByRole("status").textContent).toContain("Then come back to this browser");
    act(() => store.set(null));
    expect(screen.queryByRole("link")).toBeNull();
  });
});
