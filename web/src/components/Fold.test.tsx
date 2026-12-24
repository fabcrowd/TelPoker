import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Fold } from "./Fold";

afterEach(cleanup);

const details = (): HTMLDetailsElement => screen.getByText("Why").closest("details") as HTMLDetailsElement;

describe("Fold", () => {
  it("is a native details element, closed, with its summary first and its content in one box", () => {
    render(<Fold summary="Why">Because.</Fold>);
    expect(details().open).toBe(false);
    // The summary is what the keyboard reaches and opens, with no script of ours.
    expect(details().firstElementChild?.tagName).toBe("SUMMARY");
    expect(details().querySelector("div")?.textContent).toBe("Because.");
  });

  it("takes an id and can start open", () => {
    render(
      <Fold summary="Why" id="why" defaultOpen>
        Because.
      </Fold>,
    );
    expect(details().id).toBe("why");
    expect(details().open).toBe(true);
  });
});
