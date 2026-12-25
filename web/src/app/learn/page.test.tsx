import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import LearnPage, { metadata } from "./page";

afterEach(cleanup);
const SECTIONS = ["A hand, step by step", "Your moves", "Which hand wins", "Words you will meet", "Try it"];

describe("/learn", () => {
  it("is titled How to play, with one h1", () => {
    render(<LearnPage />);
    expect(metadata.title).toBe("How to play");
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["How to play"]);
  });

  it("has the five sections, each listed under On this page", () => {
    render(<LearnPage />);
    const headings = screen.getAllByRole("heading", { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual(SECTIONS);
    const entries = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(entries.map((entry) => entry.getAttribute("href"))).toEqual(headings.map((heading) => `#${heading.id}`));
  });

  it("draws the example hand with a text alternative", () => {
    render(<LearnPage />);
    expect(screen.getByRole("img", { name: /your two cards: ace of spades, king of diamonds/i })).toBeTruthy();
    const best = screen.getByRole("img", { name: /your best five/i });
    expect(best.querySelectorAll(".tp-card.win")).toHaveLength(5);
    expect(best.querySelectorAll(".tp-card.dim")).toHaveLength(2);
  });

  it("shows the hand rankings chart", () => {
    render(<LearnPage />);
    expect(within(screen.getByTestId("hand-ranks")).getByText("Royal flush")).toBeTruthy();
  });

  it("gives each glossary word an id to link to", () => {
    render(<LearnPage />);
    for (const id of ["blinds", "button", "buy-in", "stack", "pot", "side-pot", "all-in", "showdown", "kicker", "pot-odds", "chips", "lobby-balance", "hand-fee", "session-key", "bot"]) {
      expect(document.getElementById(id)?.querySelector("dt"), id).toBeTruthy();
    }
  });

  it("draws the button and the blinds with a text alternative", () => {
    render(<LearnPage />);
    const drawing = screen.getByRole("img", { name: /dealer button.*small blind.*big blind/i });
    expect(drawing.querySelector(".tp-dealer")?.textContent).toBe("D");
    expect(drawing.textContent).toContain("SB");
    expect(drawing.textContent).toContain("BB");
  });

  it("pictures each move with the table's button, hidden from assistive technology", () => {
    render(<LearnPage />);
    const pictures = [...document.querySelectorAll(".tp-action")];
    expect(pictures.map((picture) => [picture.textContent, picture.classList[1]])).toEqual([
      ["Fold", "fold"],
      ["Check", "call"],
      ["Call", "call"],
      ["Raise", "raise"],
      ["All-in", "raise"],
    ]);
    for (const picture of pictures) {
      expect(picture.tagName).toBe("SPAN");
      expect(picture.getAttribute("aria-hidden")).toBe("true");
      expect(picture.hasAttribute("tabindex")).toBe(false);
    }
    expect([...document.querySelectorAll("dt")].slice(0, 5).map((term) => term.lastChild?.textContent)).toEqual(["Fold", "Check", "Call", "Bet or raise", "All-in"]);
  });

  it("keeps the glossary a list of 15 words", () => {
    render(<LearnPage />);
    const list = document.getElementById("blinds")!.parentElement!;
    expect(list.tagName).toBe("DL");
    expect(list.querySelectorAll(":scope > div[id]")).toHaveLength(15);
  });

  // The engine: applyDeal in packages/shared/src/engine/hand.ts.
  it("says who starts the first round of betting, and who starts the later ones", () => {
    render(<LearnPage />);
    const text = document.body.textContent ?? "";
    expect(text).toContain("The first round of betting starts with the player after the big blind.");
    expect(text).toContain("From now on, betting starts with the first player after the button who can bet.");
  });

  it("gives side pots to those who paid into them, with a link to the word", () => {
    render(<LearnPage />);
    expect(document.body.textContent).toContain("each pot and side pot goes to the best hand that paid into it, and ties split it.");
    expect(screen.getByRole("link", { name: "side pot" }).getAttribute("href")).toBe("#side-pot");
  });

  it("says which keys need a second press", () => {
    render(<LearnPage />);
    expect(document.body.textContent).toContain("Press F twice to fold when checking is free, and Enter twice to bet all-in.");
  });

  it("ends with a practice hand and the tables", () => {
    render(<LearnPage />);
    expect(screen.getByRole("link", { name: "Try a practice hand" }).getAttribute("href")).toBe("/practice");
    expect(screen.getByRole("link", { name: "See the tables" }).getAttribute("href")).toBe("/#tables");
  });
});
