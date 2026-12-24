import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ErrorPage from "./error";
import NotFoundPage from "./not-found";

afterEach(cleanup);

function expectWaysBack(): void {
  expect(screen.getByRole("link", { name: "Go to the lobby" }).getAttribute("href")).toBe("/");
  expect(screen.getByRole("link", { name: "See the leaderboard" }).getAttribute("href")).toBe("/leaderboard");
}

describe("the not-found page", () => {
  it("says what happened and leads back, with the lamp lit", () => {
    const { container } = render(<NotFoundPage />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Page not found");
    expect(screen.getByText("There is no page at this address.")).toBeTruthy();
    expectWaysBack();
    expect(container.querySelector('svg[aria-hidden="true"]')?.getAttribute("data-lamp")).toBe("lit");
  });
});

describe("the error page", () => {
  it("says what happened, tries again on request and leads back", () => {
    const reset = vi.fn();
    const retry = vi.fn();
    const props = { error: new Error("secret detail"), reset, retry };
    const { container } = render(<ErrorPage {...props} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Something went wrong");
    expect(document.body.textContent).not.toContain("secret detail");
    expectWaysBack();
    expect(container.querySelector("[data-lamp]")?.getAttribute("data-lamp")).toBe("out");
    expect(retry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });
});
