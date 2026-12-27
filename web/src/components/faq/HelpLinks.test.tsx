import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

import { HelpLinks } from "./HelpLinks";

afterEach(() => {
  cleanup();
  window.location.hash = "";
  vi.clearAllMocks();
});

describe("the old addresses of the home page", () => {
  it("shows nothing: the header's menu links to the help page", () => {
    const { container } = render(<HelpLinks />);
    expect(container.innerHTML).toBe("");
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
