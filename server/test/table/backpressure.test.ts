// A client that does not read cannot make the server queue without bound, on either WebSocket channel.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerChatRoutes, type ChatRouteDeps } from "../../src/chat/routes";
import type { TableHub, Connection } from "../../src/table/hub";
import { registerTableRoutes } from "../../src/table/ws";

const CAP_BYTES = 1024 * 1024;
const ORIGIN = "http://localhost:3000";
const limits = { maxConnections: 10, maxConnectionsPerIp: 10, clientKey: () => "one" };

class Socket {
  readonly OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  readonly send = vi.fn();
  readonly terminate = vi.fn();
  readonly close = vi.fn();
  readonly ping = vi.fn();
  readonly #closed: (() => void)[] = [];
  on(event: string, listener: () => void): void {
    if (event === "close") this.#closed.push(listener);
  }
  /** Stops the heartbeat. */
  end(): void {
    for (const listener of this.#closed) listener();
  }
}

type Handler = (socket: Socket, req: FastifyRequest) => void;

/** The handler a registration puts on its WebSocket path. */
function channel(register: (app: FastifyInstance) => void): Handler {
  let handler: Handler | null = null;
  const app = {
    get: (_path: string, options: unknown, fn?: Handler) => {
      if (fn !== undefined && (options as { websocket?: boolean }).websocket === true) handler = fn;
    },
    post: () => undefined,
    addHook: () => undefined,
  };
  register(app as unknown as FastifyInstance);
  if (handler === null) throw new Error("no channel");
  return handler;
}

const socket = new Socket();
afterEach(() => {
  socket.end();
  socket.bufferedAmount = 0;
  vi.clearAllMocks();
});

/** The send function each channel gives to what publishes on it, for the one connected socket. */
const channels: [string, () => (message: unknown) => void][] = [
  [
    "game",
    () => {
      let last: Connection | null = null;
      const hub = {
        connect: (conn: Connection) => {
          last = conn;
          return { receive: async () => undefined, closed: () => undefined };
        },
      } as unknown as TableHub;
      channel((app) => registerTableRoutes(app, { hub, loops: new Map(), webOrigin: ORIGIN, info: {} as never }, limits))(socket, {} as FastifyRequest);
      return (message) => (last as unknown as Connection).send(message as never);
    },
  ],
  [
    "chat",
    () => {
      let listener: (event: unknown) => void = () => undefined;
      const chat = { listen: (fn: (event: unknown) => void) => ((listener = fn), () => undefined) };
      const deps = { chat, webOrigin: ORIGIN, publicWsUrl: null, limits } as unknown as ChatRouteDeps;
      channel((app) => registerChatRoutes(app, deps))(socket, {} as FastifyRequest);
      return listener;
    },
  ],
];

describe.each(channels)("the %s channel and a client that does not read", (_name, connect) => {
  it("sends while the unsent bytes are within the cap", () => {
    const send = connect();
    socket.bufferedAmount = CAP_BYTES;
    send({ type: "pong" });
    expect(socket.send).toHaveBeenCalledWith('{"type":"pong"}');
    expect(socket.terminate).not.toHaveBeenCalled();
  });

  it("queues nothing more above the cap and cuts the connection off", () => {
    const send = connect();
    socket.bufferedAmount = CAP_BYTES + 1;
    send({ type: "pong" });
    expect(socket.send).not.toHaveBeenCalled();
    expect(socket.terminate).toHaveBeenCalledOnce();
  });
});
