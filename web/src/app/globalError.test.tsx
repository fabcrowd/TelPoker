import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import GlobalErrorPage from "./global-error";

// A file of its own: React adds no listeners to a document that an earlier test's root has already used.
afterEach(cleanup);

describe("the global error page", () => {
  it("tries again on request and leads back", () => {
    const retry = vi.fn();
    // It brings its own <html>, so it is rendered into the document itself.
    render(<GlobalErrorPage error={new Error("secret detail")} retry={retry} />, { container: document as unknown as HTMLElement });
    expect(screen.getByRole("link", { name: "Go to the lobby" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "See the leaderboard" }).getAttribute("href")).toBe("/leaderboard");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("brings its own document and brand, and nothing the Content-Security-Policy refuses", () => {
    const html = renderToStaticMarkup(<GlobalErrorPage error={new Error("secret detail")} retry={() => undefined} />);
    expect(html).toMatch(/^<html lang="en">/);
    expect(html).toContain("Your TEL is held by the contracts, not by this page.");
    expect(html).toContain("Telcoin<b>Poker</b>");
    expect(html).not.toMatch(/<style|<script|<img|data:|https?:|secret detail/);
  });
});
