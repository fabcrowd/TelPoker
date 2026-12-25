import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NavMenu } from "./NavMenu";

const page = vi.hoisted(() => ({ path: "/one" }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path }));

afterEach(() => {
  cleanup();
  page.path = "/one";
});

const LINKS = [
  { href: "/one", label: "One", current: true },
  { href: "/two", label: "Two" },
];
const button = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name: "Help" });
const expanded = (): string | null => button().getAttribute("aria-expanded");
const link = (name: string): HTMLElement => screen.getByRole("link", { name });

function show(onPress = vi.fn()): void {
  render(
    <>
      <NavMenu label="Help" links={LINKS}>
        <button type="button" onClick={onPress}>
          Sign out
        </button>
      </NavMenu>
      <a href="/outside">Outside</a>
    </>,
  );
}

describe("NavMenu", () => {
  it("is a disclosure of links, not a menu widget, and starts closed", () => {
    show();
    expect(button().tagName).toBe("BUTTON");
    expect(button().type).toBe("button");
    expect(expanded()).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("link", { name: "One" })).toBeNull();
    expect(document.getElementById(button().getAttribute("aria-controls") ?? "")).not.toBeNull();
  });

  it("opens and closes by its button, and lists the links with the current page marked", () => {
    show();
    fireEvent.click(button());
    expect(expanded()).toBe("true");
    expect(link("One").getAttribute("href")).toBe("/one");
    expect(link("One").getAttribute("aria-current")).toBe("page");
    expect(link("Two").getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    fireEvent.click(button());
    expect(expanded()).toBe("false");
  });

  it("closes on Escape and gives focus back to the button", () => {
    show();
    fireEvent.click(button());
    link("Two").focus();
    fireEvent.keyDown(link("Two"), { key: "Escape" });
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button());
  });

  // Safari gives a clicked button no focus, so the key arrives at the page itself.
  it("closes on Escape when nothing inside has focus", () => {
    show();
    fireEvent.click(button());
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(expanded()).toBe("false");
  });

  it("closes when the page's path changes, as with the browser's Back", () => {
    const view = (
      <NavMenu label="Help" links={LINKS}>
        {null}
      </NavMenu>
    );
    const { rerender } = render(view);
    fireEvent.click(button());
    page.path = "/two";
    rerender(<NavMenu label="Help" links={LINKS} />);
    expect(expanded()).toBe("false");
  });

  it("closes on a click outside, and stays open for a click inside", () => {
    show();
    fireEvent.click(button());
    fireEvent.pointerDown(link("Two"));
    expect(expanded()).toBe("true");
    fireEvent.pointerDown(document.body);
    expect(expanded()).toBe("false");
  });

  it("closes when focus leaves it, not when focus moves inside", () => {
    show();
    fireEvent.click(button());
    fireEvent.blur(button(), { relatedTarget: link("One") });
    expect(expanded()).toBe("true");
    fireEvent.blur(link("One"), { relatedTarget: screen.getByRole("link", { name: "Outside" }) });
    expect(expanded()).toBe("false");
  });

  it("closes when a link is followed", () => {
    show();
    fireEvent.click(button());
    fireEvent.click(link("Two"));
    expect(expanded()).toBe("false");
  });
});
