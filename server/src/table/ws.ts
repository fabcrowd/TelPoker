// Fastify routes of the table service: the WebSocket game channel and GET /api/table/config.
import { TABLE_WS_PATH, type ApiResponse, type TableServiceConfig } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { requireWebOrigin, socketGate, type WsLimits } from "../http/sockets";
import type { TableHub } from "./hub";
import { registerLobbyRoute } from "./lobbyRoute";
import type { TableLoop } from "./tableLoop";

const POLICY_VIOLATION = 1008;

export interface TableRoutesDeps {
  hub: TableHub;
  loops: ReadonlyMap<number, TableLoop>;
  webOrigin: string;
  /** Static parts of the config response; the tables are read from the loops at request time. */
  info: Omit<TableServiceConfig, "tables" | "wsUrl"> & { publicWsUrl: string | null };
}

/** Needs the WebSocket plugin, which buildApp registers. */
export function registerTableRoutes(app: FastifyInstance, deps: TableRoutesDeps, limits: WsLimits): void {
  const { hub, loops, webOrigin, info } = deps;
  const admit = socketGate(limits);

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
      onRequest: requireWebOrigin(webOrigin),
    },
    (socket, req) => {
      if (!admit(socket, req)) return;
      const handle = hub.connect({
        send: (message) => {
          if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
        },
        close: () => socket.close(POLICY_VIOLATION),
      });
      socket.on("message", (data) => {
        handle.receive(data.toString()).catch((error: unknown) => {
          app.log.error({ err: error }, "game channel message failed");
        });
      });
      socket.on("close", () => handle.closed());
    },
  );
}
