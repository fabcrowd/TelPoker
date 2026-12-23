// What every WebSocket channel of the server shares: the Origin check, the connection caps and the heartbeat.
import type { WebSocket } from "@fastify/websocket";
import type { FastifyReply, FastifyRequest } from "fastify";

const HEARTBEAT_MS = 30_000;
const POLICY_VIOLATION = 1008;
const TRY_AGAIN_LATER = 1013;
/** Unsent bytes a connection may hold: many times the largest message of a channel, so only a client that stopped reading gets there. */
const MAX_BUFFERED_BYTES = 1024 * 1024;

export interface WsLimits {
  maxConnections: number;
  maxConnectionsPerIp: number;
  /** The client a connection counts for: the same key as the rate limits. */
  clientKey(req: FastifyRequest): string;
}

/** The Origin header is required and must equal WEB_ORIGIN, so a page on another site cannot open the channel. */
export const requireWebOrigin = (webOrigin: string) => async (req: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
  if (req.headers.origin === webOrigin) return undefined;
  return reply.code(403).send({ success: false, error: { code: "FORBIDDEN", message: "Origin not allowed." } });
};

/** Sends to an open socket, and cuts off one that is not read: whatever is queued for it, a close frame too, stays in memory. */
export function sendJson(socket: WebSocket, message: unknown): void {
  if (socket.readyState !== socket.OPEN) return;
  if (socket.bufferedAmount > MAX_BUFFERED_BYTES) return socket.terminate();
  socket.send(JSON.stringify(message));
}

/** Counts the connections of one channel. The returned function admits a socket and watches it, or closes it and answers false. */
export function socketGate(limits: WsLimits): (socket: WebSocket, req: FastifyRequest) => boolean {
  /** Open connections per client. */
  const open = new Map<string, number>();
  let total = 0;
  return (socket, req) => {
    const client = limits.clientKey(req);
    const mine = open.get(client) ?? 0;
    if (total >= limits.maxConnections) {
      socket.close(TRY_AGAIN_LATER, "Server is full");
      return false;
    }
    if (mine >= limits.maxConnectionsPerIp) {
      socket.close(POLICY_VIOLATION, "Too many connections from this address");
      return false;
    }
    total += 1;
    open.set(client, mine + 1);
    let alive = true;
    socket.on("pong", () => {
      alive = true;
    });
    const heartbeat = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, HEARTBEAT_MS);
    socket.on("close", () => {
      clearInterval(heartbeat);
      total -= 1;
      const left = (open.get(client) ?? 1) - 1;
      if (left > 0) open.set(client, left);
      else open.delete(client);
    });
    return true;
  };
}
