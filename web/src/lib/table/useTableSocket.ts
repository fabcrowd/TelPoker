"use client";

import { type HandResultView, type PublicTableState, type ServerMessage, type TableErrorCode } from "@telcoinpoker/shared";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { useCallback, useEffect, useRef, useState } from "react";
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
  attempts: number;
  authed: boolean;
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

const RECONNECT_BASE_MS = 1000;
const RECONNECT_CAP_MS = 15_000;

/** The wait before the next try after `failures` failed attempts in a row (1 or more): it doubles up to a cap. */
export function reconnectDelayMs(failures: number): number {
  return Math.min(RECONNECT_CAP_MS, RECONNECT_BASE_MS * 2 ** (failures - 1));
}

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

    const connect = (): void => {
      const socket = new WebSocket(wsUrl);
      socketRef.current = socket;
      socket.onopen = () => {
        if (stopped) return;
        failures = 0;
        setAttempts(0);
        setConnected(true);
      };
      socket.onclose = () => {
        // A replaced socket can close after the new one opened: it must not mark the new connection as lost.
        if (stopped) return;
        failures += 1;
        setAttempts(failures);
        setConnected(false);
        setAuthed(false);
        timer = setTimeout(connect, reconnectDelayMs(failures));
      };
      socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as ServerMessage;
        handle(socket, message).catch(() => {
          report("Could not process a message from the table.", null);
        });
      };
    };

    const handle = async (socket: WebSocket, message: ServerMessage): Promise<void> => {
      switch (message.type) {
        case "hello": {
          const expected = expectedRef.current;
          if (expected !== null && !helloMatches(message, expected)) {
            onStaleRef.current?.({ chainId: message.chainId, handLedger: message.handLedger });
            return;
          }
          socket.send(JSON.stringify({ type: "watch", table }));
          if (sessionKey !== null && owner !== null) {
            const signature = await privateKeyToAccount(sessionKey).signMessage({ message: message.authMessage });
            socket.send(JSON.stringify({ type: "auth", owner, signature }));
          }
          return;
        }
        case "authed":
          setAuthed(true);
          return;
        case "state":
          setState(message.state);
          return;
        case "hole":
          setHole({ handId: message.handId, seat: message.seat, cards: message.cards, salt: message.salt });
          return;
        case "result":
          setResult(message.result);
          return;
        case "error":
          report(message.message, message.code);
          return;
        case "seedRequest": {
          const ctx = chainRef.current;
          if (sessionKey === null || ctx === null) {
            report("A seed was requested, but your wallet is not connected, so none was sent.", null);
            return;
          }
          const request = { table: message.table, handId: message.handId, seat: message.seat };
          const outcome = await seedGate.run(request, socket, (current) =>
            answerSeedRequest({ request, chain: ctx, sessionKey, socket: current, deadlineMs: message.deadlineMs }),
          );
          if (outcome !== null) {
            report(outcome.sent ? null : outcome.reason, null);
          }
          return;
        }
        default:
      }
    };

    connect();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      socketRef.current?.close();
      socketRef.current = null;
      setAttempts(0);
      setConnected(false);
      setAuthed(false);
    };
  }, [wsUrl, table, owner, sessionKey, attempt]);

  const reconnect = useCallback(() => {
    report(null, null);
    setAttempt((n) => n + 1);
  }, [report]);

  return { connected, attempts, authed, state, hole, result, notice, noticeCode, noticeSeq, send, reconnect };
}
