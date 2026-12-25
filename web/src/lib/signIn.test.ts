import { metaMaskDeepLink } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import { isHandheld, SIGN_IN_PARAM, SIGN_IN_VALUE, signInAction, takeSignInMarker, withoutSignInMarker, withSignInMarker } from "./signIn";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 14; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

describe("what the sign-in button does", () => {
  it.each([
    [true, true, "prompt"],
    [true, false, "prompt"],
    [false, true, "open-app"],
    [false, false, "install"],
  ] as const)("wallet %s, phone or tablet %s: %s", (hasWallet, handheld, action) => {
    expect(signInAction(hasWallet, handheld)).toBe(action);
  });
});

describe("phone or tablet", () => {
  it.each([
    ["an iPhone", { userAgent: IPHONE, maxTouchPoints: 5 }, true],
    ["an Android tablet, which says it is not mobile", { userAgent: ANDROID_TABLET, maxTouchPoints: 5, userAgentData: { mobile: false } }, true],
    ["a browser that says it is mobile", { userAgent: WINDOWS, maxTouchPoints: 0, userAgentData: { mobile: true } }, true],
    ["an iPad that reports as a Mac", { userAgent: MAC, maxTouchPoints: 5 }, true],
    ["a Mac", { userAgent: MAC, maxTouchPoints: 0 }, false],
    ["a Windows laptop with a touch screen", { userAgent: WINDOWS, maxTouchPoints: 10, userAgentData: { mobile: false } }, false],
  ])("%s: %s", (_name, nav, handheld) => {
    expect(isHandheld(nav)).toBe(handheld);
  });
});

describe("the marker in the address", () => {
  const plain = "https://telcoinpoker.com/login?next=%2Ftable%2F1";

  it("is added once and keeps the rest of the address", () => {
    const marked = withSignInMarker(plain);
    expect(new URL(marked).searchParams.get(SIGN_IN_PARAM)).toBe(SIGN_IN_VALUE);
    expect(new URL(marked).searchParams.get("next")).toBe("/table/1");
    expect(withSignInMarker(marked)).toBe(marked);
    expect(metaMaskDeepLink(marked)).toBe(`https://metamask.app.link/dapp/telcoinpoker.com/login?next=%2Ftable%2F1&${SIGN_IN_PARAM}=${SIGN_IN_VALUE}`);
  });

  it("is removed again", () => {
    expect(withoutSignInMarker(withSignInMarker(plain))).toBe(plain);
    expect(withoutSignInMarker("https://telcoinpoker.com/login")).toBe("https://telcoinpoker.com/login");
  });

  afterEach(() => window.history.replaceState(null, "", "/"));

  it("is taken from the address one time", () => {
    window.history.replaceState(null, "", `/login?${SIGN_IN_PARAM}=${SIGN_IN_VALUE}`);
    expect(takeSignInMarker()).toBe(true);
    expect(window.location.pathname + window.location.search).toBe("/login");
    expect(takeSignInMarker()).toBe(false);
  });

  it("does not take another value of the same name", () => {
    window.history.replaceState(null, "", `/login?${SIGN_IN_PARAM}=other`);
    expect(takeSignInMarker()).toBe(false);
    expect(window.location.search).toBe(`?${SIGN_IN_PARAM}=other`);
  });
});
