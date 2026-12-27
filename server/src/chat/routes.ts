// GET /api/chat, POST /api/chat, POST /api/chat/moderate, and the chat channel. Writing goes over HTTP, where the session
// cookie, the Origin check and the rate limits already are. The channel only sends: it carries nothing a visitor may not see.
import { CHAT_MODERATIONS, CHAT_WS_PATH, type ApiResponse, type ChatMessageView, type ChatView } from "@telcoinpoker/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireWebOrigin, sendJson, socketGate, type WsLimits } from "../http/sockets";
import type { ChatService } from "./service";

/** Per client address, because new accounts cost nothing. The service also limits each player. */
export const POST_LIMIT = { max: 20, timeWindow: "1 minute" } as const;
/** Longer than any valid message, so the service can say what is wrong with one that is too long. */
const MAX_RAW_TEXT = 2_000;
const POLICY_VIOLATION = 1008;

/** A table number; the service says whether that table is there. */
const tableNumber = z.number().int().min(1).max(2_147_483_647);
const roomQuery = z.object({ table: z.coerce.number().pipe(tableNumber).optional() });
const postBody = z.object({ text: z.string().max(MAX_RAW_TEXT), table: tableNumber.optional() });
const moderateBody = z.object({ id: z.number().int().min(1).max(2_147_483_647), action: z.enum(CHAT_MODERATIONS) });

export interface ChatRouteDeps {
  chat: ChatService;
  webOrigin: string;
  /** The game channel's public address when one is set (PUBLIC_WS_URL): the chat channel is on the same host. */
  publicWsUrl: string | null;
  limits: WsLimits;
  callerAddress(req: FastifyRequest): Promise<string | null>;
  requireAddress(req: FastifyRequest): Promise<string>;
}

export function registerChatRoutes(app: FastifyInstance, deps: ChatRouteDeps): void {
  const { chat, webOrigin, publicWsUrl } = deps;
  const wsUrl = (req: FastifyRequest): string => {
    const base = publicWsUrl ?? `${webOrigin.startsWith("https:") ? "wss" : "ws"}://${req.headers.host ?? "localhost"}`;
    return new URL(CHAT_WS_PATH, base).toString();
  };

  app.get("/api/chat", async (req): Promise<ApiResponse<ChatView>> => {
    const { table } = roomQuery.parse(req.query);
    return { success: true, data: { ...(await chat.view(await deps.callerAddress(req), table ?? null)), wsUrl: wsUrl(req) } };
  });

  app.post("/api/chat", { config: { rateLimit: POST_LIMIT } }, async (req): Promise<ApiResponse<ChatMessageView>> => {
    const address = await deps.requireAddress(req);
    const { text, table } = postBody.parse(req.body ?? {});
    return { success: true, data: await chat.post(address, text, table ?? null) };
  });

  app.post("/api/chat/moderate", async (req): Promise<ApiResponse<{ ids: number[] }>> => {
    const address = await deps.requireAddress(req);
    const { id, action } = moderateBody.parse(req.body ?? {});
    return { success: true, data: { ids: await chat.moderate(address, id, action) } };
  });

  const admit = socketGate(deps.limits);
  app.get(CHAT_WS_PATH, { websocket: true, onRequest: requireWebOrigin(webOrigin) }, (socket, req) => {
    if (!admit(socket, req)) return;
    let table: number | null = null;
    try {
      table = roomQuery.parse(req.query ?? {}).table ?? null;
      if (table !== null) chat.checkRoom(table);
    } catch {
      return socket.close(POLICY_VIOLATION, "There is no table with that number.");
    }
    const stop = chat.listen((event) => sendJson(socket, event), table);
    // Our page never sends anything here.
    socket.on("message", () => socket.close(POLICY_VIOLATION, "This channel only sends"));
    socket.on("close", stop);
  });
  app.addHook("onClose", async () => chat.close());
}
