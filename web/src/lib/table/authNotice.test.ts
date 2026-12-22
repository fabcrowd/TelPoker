import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useAuthResolved } from "./notices";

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
