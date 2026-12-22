import { Phase, pokerDomain, seedTypedData } from "@telcoinpoker/shared";
import { bytesToHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { handView, type ChainContext } from "./chain";

export interface SeedRequest {
  table: number;
  handId: string;
  seat: number;
}

export interface SeedSocket {
  send(data: string): void;
  /** WebSocket.readyState when known; a socket that is not OPEN (1) drops a send silently. */
  readonly readyState?: number;
}

export type SeedOutcome = { sent: true } | { sent: false; reason: string };

const SOCKET_OPEN = 1;
const POLL_MS = 1000;
/** The node is usually only a moment behind, so the first tries come faster. */
const FAST_POLL_MS = 250;
const FAST_FOR_MS = 3000;
/** `handView` of a hand the node has not seen: the contract's NONE phase. */
const UNKNOWN_HAND = 0;
/** Stop polling this long before the request's deadline, so a late seed is never signed. */
const DEADLINE_MARGIN_MS = 2000;

/**
 * Answers a seedRequest. The seed is created and signed only after the chain shows this hand open for this table. One read
 * can run ahead of the node that serves it (the server's openHand transaction is a moment old), so the chain is polled until it
 * shows the hand, or until the request's deadline (less a margin) has passed. Then nothing is sent and the reason is returned.
 */
export async function answerSeedRequest(input: SeedAnswerInput): Promise<SeedOutcome> {
  try {
    return await answerSeedUnguarded(input);
  } catch {
    return { sent: false, reason: "Could not prepare the seed, so none was sent." };
  }
}

export interface SeedAnswerInput {
  request: SeedRequest;
  chain: ChainContext;
  sessionKey: Hex;
  socket: SeedSocket;
  random?: () => Uint8Array;
  /** Wall-clock ms when the server stops waiting for seeds. Without it the chain is read once. */
  deadlineMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

async function answerSeedUnguarded(input: SeedAnswerInput): Promise<SeedOutcome> {
  const { request, chain, sessionKey, socket } = input;
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const handId = BigInt(request.handId);
  const startedMs = now();
  let unreadable = false;
  for (;;) {
    try {
      // One read is enough: the contract keeps a hand in Opened only while it is its table's open hand (HandLedger openHand, startHand, _finish).
      const view = await handView(chain, handId);
      if (view.phase === Phase.Opened && view.table === request.table) break;
      if (view.phase !== UNKNOWN_HAND) {
        return { sent: false, reason: "The chain does not show this hand as open for this table, so no seed was sent." };
      }
      unreadable = false;
    } catch {
      unreadable = true;
    }
    const pollMs = now() - startedMs < FAST_FOR_MS ? FAST_POLL_MS : POLL_MS;
    if (input.deadlineMs === undefined || now() + pollMs > input.deadlineMs - DEADLINE_MARGIN_MS) {
      return {
        sent: false,
        reason: unreadable
          ? "Could not read the chain through your wallet, so no seed was sent."
          : "The chain does not show this hand as open for this table, so no seed was sent.",
      };
    }
    await sleep(pollMs);
  }
  const bytes = input.random ? input.random() : crypto.getRandomValues(new Uint8Array(32));
  const playerSeed = bytesToHex(bytes);
  const domain = pokerDomain(chain.config.chainId, chain.config.contracts.handLedger);
  const signature = await privateKeyToAccount(sessionKey).signTypedData(
    seedTypedData(domain, { table: request.table, handId, seat: request.seat, playerSeed }),
  );
  if (socket.readyState !== undefined && socket.readyState !== SOCKET_OPEN) {
    return { sent: false, reason: "The connection to the table dropped before the seed could be sent. It is asked for again when you reconnect." };
  }
  socket.send(JSON.stringify({ type: "seed", table: request.table, handId: request.handId, seat: request.seat, playerSeed, signature }));
  return { sent: true };
}

/**
 * One answer per hand, seat and connection. While an answer is still polling, a request that arrives on a newer connection (a reconnect)
 * is not answered twice, but its socket takes over, so the seed goes out on the connection that is alive. Once an answer was sent, the same
 * request on a NEW connection is answered again (the first send may have died with its socket; the server refuses a true duplicate
 * without voiding the hand), and on the same connection it is not. Any outcome that is not a confirmed send, a throw included, clears the entry.
 */
export function createSeedGate() {
  const entries = new Map<string, { connection: SeedSocket; socket: SeedSocket; inFlight: boolean }>();
  return {
    /** Runs `answer` with a socket that always points at the newest connection; null when this hand and seat were already answered here. */
    async run(request: SeedRequest, socket: SeedSocket, answer: (current: SeedSocket) => Promise<SeedOutcome>): Promise<SeedOutcome | null> {
      const key = `${request.table}:${request.handId}:${request.seat}`;
      const existing = entries.get(key);
      if (existing && existing.inFlight) {
        existing.socket = socket;
        existing.connection = socket;
        return null;
      }
      if (existing && existing.connection === socket) return null;
      const entry = { connection: socket, socket, inFlight: true };
      entries.set(key, entry);
      let outcome: SeedOutcome;
      try {
        outcome = await answer({ send: (data) => entry.socket.send(data), get readyState() { return entry.socket.readyState; } });
      } catch {
        outcome = { sent: false, reason: "Could not send the seed." };
      }
      entry.inFlight = false;
      if (!outcome.sent && entries.get(key) === entry) entries.delete(key);
      return outcome;
    },
  };
}
