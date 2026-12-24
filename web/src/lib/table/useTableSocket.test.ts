import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { helloMatches, useTableSocket } from "./useTableSocket";

describe("helloMatches", () => {
  const expected = { chainId: 2017, handLedger: "0x00000000000000000000000000000000000000A1" };

  it("accepts the same chain and ledger, whatever the address case", () => {
    expect(helloMatches({ chainId: 2017, handLedger: "0x00000000000000000000000000000000000000a1" }, expected)).toBe(true);
  });

  it("rejects another ledger (a replaced server) or another chain", () => {
    expect(helloMatches({ chainId: 2017, handLedger: "0x00000000000000000000000000000000000000b2" }, expected)).toBe(false);
    expect(helloMatches({ chainId: 731, handLedger: expected.handLedger }, expected)).toBe(false);
  });
});

describe("proving the session key", () => {
  class FakeSocket {
    static readonly OPEN = 1;
    static all: FakeSocket[] = [];
    readyState = 0;
    sent: string[] = [];
    onopen: () => void = () => undefined;
    onclose: () => void = () => undefined;
    onmessage: (e: { data: string }) => void = () => undefined;
    constructor() {
      FakeSocket.all.push(this);
    }
    send(data: string): void {
      this.sent.push((JSON.parse(data) as { type: string }).type);
    }
    close(): void {}
  }
  const owner = "0x00000000000000000000000000000000000000d4";
  const sessionKey = `0x${"11".repeat(32)}` as const;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    vi.stubGlobal("WebSocket", FakeSocket);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const receive = (message: object): void => act(() => FakeSocket.all.at(-1)!.onmessage({ data: JSON.stringify(message) }));
  const open = () => {
    const hook = renderHook(() => useTableSocket({ wsUrl: "ws://localhost/ws", table: 1, owner, sessionKey, chain: null }));
    const socket = FakeSocket.all[0]!;
    act(() => {
      socket.readyState = 1;
      socket.onopen();
    });
    return { ...hook, socket };
  };
  const sendAuth = async () => {
    const opened = open();
    receive({ type: "hello", chainId: 2017, handLedger: owner, authMessage: "prove" });
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(opened.socket.sent).toContain("auth");
    return opened;
  };

  it("keeps this table's hole cards when the same player's other table deals", () => {
    const { result } = open();
    const hole = { type: "hole", handId: "4", seat: 0, cards: [1, 2], salt: "0x01" };
    receive({ ...hole, table: 1 });
    expect(result.current.hole).toEqual({ handId: "4", seat: 0, cards: [1, 2], salt: "0x01" });
    receive({ ...hole, table: 2, handId: "9", seat: 3, cards: [3, 4], salt: "0x02" });
    expect(result.current.hole).toEqual({ handId: "4", seat: 0, cards: [1, 2], salt: "0x01" });
  });

  it("is under way from the open connection, before the server has said hello", () => {
    expect(open().result.current.proving).toBe(true);
  });

  it("is under way after the auth message, and over once the server accepts it", async () => {
    const { result } = await sendAuth();
    expect(result.current.proving).toBe(true);
    receive({ type: "authed" });
    expect(result.current).toMatchObject({ proving: false, authed: true });
  });

  for (const code of ["AUTH_FAILED", "NOT_AUTHENTICATED"]) {
    it(`is over on a ${code} answer`, async () => {
      const { result } = await sendAuth();
      receive({ type: "error", code, message: "No." });
      expect(result.current.proving).toBe(false);
    });
  }

  it("is over after 6 seconds without an answer", async () => {
    const { result } = await sendAuth();
    act(() => void vi.advanceTimersByTime(5_999));
    expect(result.current.proving).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current).toMatchObject({ proving: false, authed: false, connected: true });
  });

  it("is over when the connection closes", async () => {
    const { result, socket } = await sendAuth();
    act(() => socket.onclose());
    expect(result.current.proving).toBe(false);
  });
});

describe("a connection that has gone silent", () => {
  class FakeSocket {
    static readonly OPEN = 1;
    static all: FakeSocket[] = [];
    /** Whether a ping gets its pong, as from a server that is still there. */
    static answers = false;
    readyState = 0;
    pings = 0;
    closed = false;
    onopen: () => void = () => undefined;
    onclose: () => void = () => undefined;
    onmessage: (e: { data: string }) => void = () => undefined;
    constructor(readonly url: string) {
      FakeSocket.all.push(this);
    }
    send(data: string): void {
      if ((JSON.parse(data) as { type: string }).type !== "ping") return;
      this.pings += 1;
      if (FakeSocket.answers) setTimeout(() => this.onmessage({ data: JSON.stringify({ type: "pong" }) }), 50);
    }
    // Like a browser, the close event comes later than the call.
    close(): void {
      this.closed = true;
    }
    open(): void {
      this.readyState = 1;
      this.onopen();
    }
    drop(): void {
      this.readyState = 3;
      this.onclose();
    }
  }
  const last = (): FakeSocket => FakeSocket.all.at(-1)!;
  const start = () => renderHook(() => useTableSocket({ wsUrl: "ws://localhost/ws", table: 1, owner: null, sessionKey: null, chain: null }));
  const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    FakeSocket.answers = false;
    vi.stubGlobal("WebSocket", FakeSocket);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const hello = (): void =>
    act(() => last().onmessage({ data: JSON.stringify({ type: "hello", chainId: 2017, handLedger: "0x00000000000000000000000000000000000000a1", authMessage: "prove" }) }));

  it("keeps counting when the server takes each connection and closes it at once", () => {
    const { result } = start();
    for (let i = 0; i < 6; i += 1) {
      act(() => last().open());
      act(() => last().drop());
      pass(15_000);
    }
    expect(result.current.attempts).toBe(6);
  });

  it("starts the count again at the server's hello, not at the open", () => {
    const { result } = start();
    act(() => last().drop());
    pass(1_000);
    act(() => last().open());
    expect(result.current).toMatchObject({ connected: true, attempts: 1 });
    hello();
    expect(result.current.attempts).toBe(0);
    // The next drop is a first failure again, with the shortest wait.
    act(() => last().drop());
    expect(result.current.attempts).toBe(1);
    pass(1_000);
    expect(FakeSocket.all).toHaveLength(3);
  });

  it("is pinged and replaced by a new connection within 25 seconds", () => {
    const { result } = start();
    const old = last();
    act(() => old.open());
    pass(10_000);
    expect(old.pings).toBe(1);
    pass(10_000);
    expect(old.closed).toBe(true);
    expect(result.current).toMatchObject({ connected: false, attempts: 1 });
    expect(result.current.send({ type: "watch", table: 1 })).toBe(false);
    pass(5_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("is not suspected while every ping is answered", () => {
    FakeSocket.answers = true;
    const { result } = start();
    act(() => last().open());
    pass(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(last().pings).toBeGreaterThanOrEqual(11);
    expect(result.current.connected).toBe(true);
  });

  it("does not take the new connection down when its close event arrives late", () => {
    const { result } = start();
    const old = last();
    act(() => old.open());
    pass(21_000);
    expect(FakeSocket.all).toHaveLength(2);
    act(() => last().open());
    hello();
    act(() => old.drop());
    expect(result.current).toMatchObject({ connected: true, attempts: 0 });
    pass(5_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  for (const [name, wake] of [
    ["the browser is back online", () => window.dispatchEvent(new Event("online"))],
    ["the page becomes visible", () => document.dispatchEvent(new Event("visibilitychange"))],
  ] as const) {
    it(`is checked at once when ${name}, and replaced within 5 seconds`, () => {
      const { result } = start();
      const old = last();
      act(() => old.open());
      // Just before the regular ping, which must not cut the 5 seconds short.
      pass(9_999);
      act(() => void wake());
      expect(old.pings).toBe(1);
      pass(4_999);
      expect(old.closed).toBe(false);
      pass(1);
      expect(old.closed).toBe(true);
      expect(result.current.connected).toBe(false);
    });
  }

  it("is kept when it answers the check after waking", () => {
    FakeSocket.answers = true;
    start();
    act(() => last().open());
    act(() => void window.dispatchEvent(new Event("online")));
    expect(last().pings).toBe(1);
    pass(30_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("leaves no timer or listener behind when the page goes", () => {
    const { unmount } = start();
    const socket = last();
    act(() => socket.open());
    act(() => void window.dispatchEvent(new Event("online")));
    expect(socket.pings).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(socket.pings).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
