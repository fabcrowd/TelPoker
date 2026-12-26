import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TrustFacts } from "./Banners";

afterEach(cleanup);

describe("the table's trust note", () => {
  it("says what the contract does only for a hand that settles, and links to what the operator can do", () => {
    render(<TrustFacts />);
    const link = screen.getByRole("link", { name: "What the operator can do" });
    expect(link.getAttribute("href")).toBe("/how-a-hand-is-checked");
    // Shown at a table, so the player keeps the seat's page open.
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.closest("p")?.textContent).toBe(
      "The contract ranks the hands and pays the pot of every hand that settles. You can always leave, and if the operator stops, you can exit without it. What the operator can do",
    );
  });
});
