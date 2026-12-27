"use client";

import { type HandResultView, type PublicTableState, type ServerMessage, type TableErrorCode } from "@telcoinpoker/shared";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { useCallback, useEffect, useRef, useState } from "react";
import { reconnectDelayMs } from "../backoff";
import type { ChainContext } from "./chain";
import { answerSeedRequest, createSeedGate } from "./seedFlow";

export interface OwnHole {
  handId: string;
  seat: number;
  cards: [number, number];
  salt: Hex;
}

export interface TableSocket {
  connected: boolean;
  /** Failed connection attempts in a row, the drop included; 0 while connected and before the first failure. */
  // While connected it falls to 0 at the server's hello, not at the open.
  attempts: number;
  authed: boolean;
  /** True once the table service says that this account is a host (it holds an admin pass). */
  host?: boolean;
  /** True while a proof of the session key is under way on this connection: at most PROVE_WAIT_MS after the `auth` message. */
  proving: boolean;
  state: PublicTableState | null;
  hole: OwnHole | null;
  result: HandResultView | null;
  notice: string | null;
  /** The server's code for `notice` when it came from the table service (NO_PROFILE, NOT_AUTHENTICATED, ...); null for local notices. */
  noticeCode: TableErrorCode | null;
  /** Goes up with every notice, so the same text raised twice can be told apart. */
  noticeSeq: number;
  /** False when the socket is not open and nothing was sent. */
  send: (message: object) => boolean;
  /** Drops the connection and opens a new one, which proves the session key again. */
  reconnect: () => void;
}

export interface ExpectedContracts {
  chainId: number;
  handLedger: string;
}

/** True when the server's hello names another chain or hand ledger than the loaded config: the server behind this URL was replaced. */
export function helloMatches(hello: { chainId: number; handLedger: string }, expected: ExpectedContracts): boolean {
  return hello.chainId === expected.chainId && hello.handLedger.toLowerCase() === expected.handLedger.toLowerCase();
}

/** A network change or a sleeping phone can kill a connection without any close event, so the page asks whether the server is still there. */
const PING_INTERVAL_MS = 10_000;
/** The shorter wait after the page wakes or the network returns, when a dead connection is likely and the player is looking. */
const WAKE_REPLY_MS = 5_000;
/** A server that fails while checking a proof may never answer it, so the wait for the answer ends by itself. */
export const PROVE_WAIT_MS = 6_000;

/** Opens the game channel: watches the table, and proves the session key when one is given. */
export function useTableSocket(input: {
  wsUrl: string | null;
  table: number;
  owner: Address | null;
  sessionKey: Hex | null;
  chain: ChainContext | null;
  /** The chain id and hand ledger of the loaded config; a hello that disagrees is reported to `onStale` and never answered with auth. */
  expected?: ExpectedContracts | null;
  onStale?: (hello: { chainId: number; handLedger: string }) => void;
}): TableSocket {
  const { wsUrl, table, owner, sessionKey, chain } = input;
  const [attempt, setAttempt] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [noticeCode, setNoticeCode] = useState<TableErrorCode | null>(null);
  const [noticeSeq, setNoticeSeq] = useState(0);
  const expectedRef = useRef(input.expected ?? null);
  expectedRef.current = input.expected ?? null;
  const onStaleRef = useRef(input.onStale);
  onStaleRef.current = input.onStale;
  const [connected, setConnected] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [proving, setProving] = useState(false);
  const [host, setHost] = useState(false);
  const [state, setState] = useState<PublicTableState | null>(null);
  const [hole, setHole] = useState<OwnHole | null>(null);
  const [result, setResult] = useState<HandResultView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const report = useCallback((text: string | null, code: TableErrorCode | null): void => {
    setNotice(text);
    setNoticeCode(code);
    if (text !== null) setNoticeSeq((n) => n + 1);
  }, []);
  const socketRef = useRef<WebSocket | null>(null);
  const seedGate = useRef(createSeedGate()).current;
  const chainRef = useRef(chain);
  chainRef.current = chain;

  const send = useCallback((message: object): boolean => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }, []);

  useEffect(() => {
    if (wsUrl === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let beat: ReturnType<typeof setInterval> | undefined;
    let wakeCheck: ReturnType<typeof setTimeout> | undefined;
    // A ping went out and nothing has come in since.
    let unanswered = false;
    let proveTimer: ReturnType<typeof setTimeout> | undefined;

    const stopProving = (): void => {
      clearTimeout(proveTimer);
      setProving(false);
    };
    const startProving = (): void => {
      clearTimeout(proveTimer);
      setProving(true);
      proveTimer = setTimeout(stopProving, PROVE_WAIT_MS);
    };

    const connect = (): void => {
      const socket = new WebSocket(wsUrl);
      socketRef.current = socket;
      socket.onopen = () => {
        if (stopped || socket !== socketRef.current) return;
        setConnected(true);
        // The proof starts with the connection: a queued action must not slip out before the server's hello is answered.
        if (sessionKey !== null && owner !== null) startProving();
        unanswered = false;
        startBeat(socket);
      };
      socket.onclose = () => {
        // A replaced socket can close after the new one opened: it must not mark the new connection as lost.
        if (stopped || socket !== socketRef.current) return;
        lost();
      };
      socket.onmessage = (event) => {
        if (socket !== socketRef.current) return;
        unanswered = false;
        const message = JSON.parse(String(event.data)) as ServerMessage;
        handle(socket, message).catch(() => {
          report("Could not process a message from the table.", null);
        });
      };
    };

    const stopBeat = (): void => {
      clearInterval(beat);
      clearTimeout(wakeCheck);
    };

    const lost = (): void => {
      stopBeat();
      stopProving();
      failures += 1;
      setAttempts(failures);
      setConnected(false);
      setAuthed(false);
      setHost(false);
      timer = setTimeout(connect, reconnectDelayMs(failures));
    };

    // Its close event may come late or never, so the socket stops being the current one before it is closed.
    const abandon = (socket: WebSocket): void => {
      socketRef.current = null;
      socket.close();
      lost();
    };

    const ping = (socket: WebSocket): void => {
      unanswered = true;
      socket.send(JSON.stringify({ type: "ping" }));
    };

    // A background tab's slowed timers give no false alarm: they only lengthen the wait for the pong, which arrives as an event.
    const startBeat = (socket: WebSocket): void => {
      stopBeat();
      beat = setInterval(() => {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (unanswered) abandon(socket);
        else ping(socket);
      }, PING_INTERVAL_MS);
    };

    const checkNow = (): void => {
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      // The interval starts over, so that a tick already due cannot cut the wait short.
      startBeat(socket);
      ping(socket);
      wakeCheck = setTimeout(() => {
        if (unanswered) abandon(socket);
      }, WAKE_REPLY_MS);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") checkNow();
    };

    const handle = async (socket: WebSocket, message: ServerMessage): Promise<void> => {
      switch (message.type) {
        case "hello": {
          // Only now is the connection established: a server that is full, or has too many from this address, accepts it and closes at once.
          failures = 0;
          setAttempts(0);
          const expected = expectedRef.current;
          if (expected !== null && !helloMatches(message, expected)) {
            stopProving();
            onStaleRef.current?.({ chainId: message.chainId, handLedger: message.handLedger });
            return;
          }
          socket.send(JSON.stringify({ type: "watch", table }));
          if (sessionKey !== null && owner !== null) {
            const signature = await privateKeyToAccount(sessionKey).signMessage({ message: message.authMessage });
            socket.send(JSON.stringify({ type: "auth", owner, signature }));
            // The wait for the answer counts from here, unless the connection was replaced while signing.
            if (!stopped && socket === socketRef.current) startProving();
          }
          return;
        }
        case "authed":
          stopProving();
          setAuthed(true);
          return;
        case "host":
          setHost(message.host);
          return;
        case "state":
          setState(message.state);
          return;
        case "hole":
          // The server sends it to every socket of the owner, so the one for another table of theirs arrives here too.
          if (message.table !== table) return;
          setHole({ handId: message.handId, seat: message.seat, cards: message.cards, salt: message.salt });
          return;
        case "result":
          setResult(message.result);
          return;
        case "error":
          // Like the hole cards, an error about the player's other table arrives here too.
          if (typeof message.table === "number" && message.table !== table) return;
          if (message.code === "AUTH_FAILED" || message.code === "NOT_AUTHENTICATED") stopProving();
          report(message.message, message.code);
          return;
        case "seedRequest": {
          const ctx = chainRef.current;
          // The other table's request is answered too, in case its tab is closed, but this table's notices stay as they are.
          const own = message.table === table;
          if (sessionKey === null || ctx === null) {
            if (own) report("A seed was requested, but your wallet is not connected, so none was sent.", null);
            return;
          }
          const request = { table: message.table, handId: message.handId, seat: message.seat };
          const outcome = await seedGate.run(request, socket, (current) =>
            answerSeedRequest({ request, chain: ctx, sessionKey, socket: current, deadlineMs: message.deadlineMs }),
          );
          if (outcome !== null && own) {
            report(outcome.sent ? null : outcome.reason, null);
          }
          return;
        }
        default:
      }
    };

    connect();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", checkNow);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stopBeat();
      stopProving();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", checkNow);
      socketRef.current?.close();
      socketRef.current = null;
      setAttempts(0);
      setConnected(false);
      setAuthed(false);
      setHost(false);
    };
  }, [wsUrl, table, owner, sessionKey, attempt]);

  const reconnect = useCallback(() => {
    report(null, null);
    setAttempt((n) => n + 1);
  }, [report]);

  return { connected, attempts, authed, host, proving, state, hole, result, notice, noticeCode, noticeSeq, send, reconnect };
}
