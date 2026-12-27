import { afterEach, describe, expect, it, vi } from "vitest";
import { serverNow, syncClock } from "./clock";

const AT = Date.UTC(2027, 0, 9, 20, 0, 0);
const answer = (date: string | null, age: string | null = null) => async () => ({ headers: new Headers({ ...(date ? { date } : {}), ...(age ? { age } : {}) }) }) as Response;

afterEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(AT);
  await syncClock(answer(new Date(AT).toUTCString()));
  vi.useRealTimers();
});

describe("the server's time", () => {
  it("corrects a phone whose clock is wrong by the response's date, and its age", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(AT - 5 * 60_000);
    await syncClock(answer(new Date(AT - 3_000).toUTCString(), "3"));
    expect(Math.abs(serverNow() - AT)).toBeLessThanOrEqual(500);
  });

  it("leaves a right clock alone, and keeps what it had when no date can be read", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(AT);
    await syncClock(answer(new Date(AT).toUTCString()));
    expect(serverNow()).toBe(AT);
    await syncClock(answer(null));
    await syncClock(async () => Promise.reject(new Error("offline")));
    expect(serverNow()).toBe(AT);
  });
});
