// Fastify routes of the table service: the WebSocket game channel and GET /api/table/config.
import websocket from "@fastify/websocket";
import {
  MAX_CLIENT_FRAME_BYTES,
  TABLE_WS_PATH,
  type ApiResponse,
  type TableServiceConfig,
} from "@telcoinpoker/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TableHub } from "./hub";
import { registerLobbyRoute } from "./lobbyRoute";
import type { TableLoop } from "./tableLoop";

const HEARTBEAT_MS = 30_000;
const POLICY_VIOLATION = 1008;
const TRY_AGAIN_LATER = 1013;

export interface WsLimits {
  maxConnections: number;
  maxConnectionsPerIp: number;
  /** The client a connection counts for: the same key as the rate limits. */
  clientKey(req: FastifyRequest): string;
}

export interface TableRoutesDeps {
  hub: TableHub;
  loops: ReadonlyMap<number, TableLoop>;
  webOrigin: string;
  /** Static parts of the config response; the tables are read from the loops at request time. */
  info: Omit<TableServiceConfig, "tables" | "wsUrl"> & { publicWsUrl: string | null };
}

export async function registerTableRoutes(app: FastifyInstance, deps: TableRoutesDeps, limits: WsLimits): Promise<void> {
  const { hub, loops, webOrigin, info } = deps;
  /** Open connections per client. */
  const open = new Map<string, number>();
  let total = 0;
  await app.register(websocket, { options: { maxPayload: MAX_CLIENT_FRAME_BYTES } });

  app.get("/api/table/config", async (req): Promise<ApiResponse<TableServiceConfig>> => {
    const scheme = webOrigin.startsWith("https:") ? "wss" : "ws";
    const wsUrl = info.publicWsUrl ?? `${scheme}://${req.headers.host ?? "localhost"}${TABLE_WS_PATH}`;
    const { publicWsUrl: _unused, ...rest } = info;
    return {
      success: true,
      data: { ...rest, wsUrl, tables: [...loops.values()].map((loop) => ({ table: loop.table, rules: loop.rules() })) },
    };
  });

  registerLobbyRoute(app, { hub, loops });

  app.get(
    TABLE_WS_PATH,
    {
      websocket: true,
      // The Origin header is required and must equal WEB_ORIGIN, so a page on another site cannot open the channel.
      onRequest: async (req, reply) => {
        if (req.headers.origin !== webOrigin) {
          return reply.code(403).send({ success: false, error: { code: "FORBIDDEN", message: "Origin not allowed." } });
        }
      },
    },
    (socket, req) => {
      const client = limits.clientKey(req);
      const mine = open.get(client) ?? 0;
      if (total >= limits.maxConnections) return socket.close(TRY_AGAIN_LATER, "Server is full");
      if (mine >= limits.maxConnectionsPerIp) return socket.close(POLICY_VIOLATION, "Too many connections from this address");
      total += 1;
      open.set(client, mine + 1);
      const handle = hub.connect({
        send: (message) => {
          if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
        },
        close: () => socket.close(POLICY_VIOLATION),
      });
      let alive = true;
      socket.on("pong", () => {
        alive = true;
      });
      const heartbeat = setInterval(() => {
        if (!alive) return socket.terminate();
        alive = false;
        socket.ping();
      }, HEARTBEAT_MS);
      socket.on("message", (data) => {
        handle.receive(data.toString()).catch((error: unknown) => {
          app.log.error({ err: error }, "game channel message failed");
        });
      });
      socket.on("close", () => {
        clearInterval(heartbeat);
        total -= 1;
        const left = (open.get(client) ?? 1) - 1;
        if (left > 0) open.set(client, left);
        else open.delete(client);
        handle.closed();
      });
    },
  );
}
