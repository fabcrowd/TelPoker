import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

import { HelpLinks } from "./HelpLinks";

afterEach(() => {
  cleanup();
  window.location.hash = "";
  vi.clearAllMocks();
});

describe("the row of help links", () => {
  it("links to the questions and the setup check", () => {
    render(<HelpLinks />);
    expect(screen.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Common questions", "/help#questions"],
      ["Check my setup", "/help#setup"],
    ]);
  });

  it.each([
    ["#faq", "/help#questions"],
    ["#faq-title", "/help#questions"],
    ["#questions", "/help#questions"],
    ["#setup", "/help#setup"],
    ["#setup-check-title", "/help#setup"],
    ["#q-faucet", "/help#q-faucet"],
  ])("sends the old address /%s to %s", (hash, to) => {
    window.location.hash = hash;
    render(<HelpLinks />);
    expect(replace).toHaveBeenCalledExactlyOnceWith(to);
  });

  it.each(["", "#tables", "#table-list", "#get-started", "#q-nothing"])("leaves /%s alone", (hash) => {
    window.location.hash = hash;
    render(<HelpLinks />);
    expect(replace).not.toHaveBeenCalled();
  });

  it("follows a hash that changes on the page", () => {
    render(<HelpLinks />);
    window.location.hash = "#faq";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(replace).toHaveBeenCalledWith("/help#questions");
  });
});
