import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Contents } from "./Contents";

const SECTIONS = [
  { id: "one", title: "One" },
  { id: "two", title: "Two" },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const marked = (): (string | null)[] =>
  within(screen.getByRole("navigation", { name: "On this page" }))
    .getAllByRole("link")
    .filter((link) => link.hasAttribute("aria-current"))
    .map((link) => link.getAttribute("href"));

/** An IntersectionObserver the test drives: `show` says whether a watched element is in view. */
function stubObserver(): { show: (id: string, inView: boolean) => void; watched: () => string[]; disconnect: () => number } {
  let report: IntersectionObserverCallback = () => {};
  const watched: Element[] = [];
  const disconnect = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        report = callback;
      }
      observe(element: Element) {
        watched.push(element);
      }
      disconnect = disconnect;
    },
  );
  return {
    show: (id, inView) => act(() => report([{ target: document.getElementById(id)!.closest("section")!, isIntersecting: inView } as unknown as IntersectionObserverEntry], {} as IntersectionObserver)),
    watched: () => watched.map((element) => element.querySelector("h2")!.id),
    disconnect: () => disconnect.mock.calls.length,
  };
}

function page() {
  for (const { id } of SECTIONS) document.body.insertAdjacentHTML("beforeend", `<section><h2 id="${id}">${id}</h2></section>`);
  return render(<Contents sections={SECTIONS} />);
}

describe("On this page", () => {
  it("marks the last section in view, keeps it between sections, and stops watching when gone", () => {
    const observer = stubObserver();
    const view = page();
    expect(observer.watched()).toEqual(["one", "two"]);
    expect(marked()).toEqual([]);
    observer.show("one", true);
    expect(marked()).toEqual(["#one"]);
    observer.show("two", true);
    expect(marked()).toEqual(["#two"]);
    observer.show("two", false);
    expect(marked()).toEqual(["#one"]);
    observer.show("one", false);
    expect(marked()).toEqual(["#one"]);
    view.unmount();
    expect(observer.disconnect()).toBe(1);
  });

  it("marks nothing in a browser without the observer", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    page();
    expect(marked()).toEqual([]);
  });
});
