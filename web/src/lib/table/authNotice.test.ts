import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { isStickyNotice, useAuthResolved, useRemovalResolved } from "./notices";

afterEach(cleanup);

const start = (initial: { code: string | null; seq: number; authed: boolean }) =>
  renderHook((p: typeof initial) => useAuthResolved(p.code, p.seq, p.authed), { initialProps: initial });

describe("a notice about proving the session key", () => {
  it("is resolved once the socket reports the key proven, and a later one is not", () => {
    for (const code of ["NOT_AUTHENTICATED", "AUTH_FAILED"]) {
      const { result, rerender } = start({ code, seq: 1, authed: false });
      expect(result.current).toBe(false);
      rerender({ code, seq: 1, authed: true });
      expect(result.current).toBe(true);
      rerender({ code, seq: 2, authed: true });
      expect(result.current).toBe(false);
    }
  });

  it("stays when the socket was already authed before it, and other notices are never touched", () => {
    expect(start({ code: "NOT_AUTHENTICATED", seq: 1, authed: true }).result.current).toBe(false);
    const { result, rerender } = start({ code: "NO_PROFILE", seq: 1, authed: false });
    rerender({ code: "NO_PROFILE", seq: 1, authed: true });
    expect(result.current).toBe(false);
  });
});

describe("a notice about being removed from a seat", () => {
  const removed = "You were offline for a minute, so you were removed from the table. Your chips are in your lobby balance.";
  const startRemoval = (initial: { code: string | null; seq: number; seated: boolean }) =>
    renderHook((p: typeof initial) => useRemovalResolved(p.code, p.seq, p.seated), { initialProps: initial });

  it("stays past the next hand, and a plain refusal does not", () => {
    expect(isStickyNotice(removed, "REMOVED")).toBe(true);
    expect(isStickyNotice("It is not your turn.", "REJECTED")).toBe(false);
  });

  it("is over once the player sits again, also when it arrived before the seat was shown empty", () => {
    const { result, rerender } = startRemoval({ code: "REMOVED", seq: 3, seated: true });
    expect(result.current).toBe(false);
    rerender({ code: "REMOVED", seq: 3, seated: false });
    expect(result.current).toBe(false);
    rerender({ code: "REMOVED", seq: 3, seated: true });
    expect(result.current).toBe(true);
    rerender({ code: "REMOVED", seq: 3, seated: false });
    expect(result.current).toBe(true);
    rerender({ code: "REMOVED", seq: 4, seated: false });
    expect(result.current).toBe(false);
  });

  it("never touches another notice", () => {
    const { result, rerender } = startRemoval({ code: "REJECTED", seq: 1, seated: false });
    rerender({ code: "REJECTED", seq: 1, seated: true });
    expect(result.current).toBe(false);
  });
});
