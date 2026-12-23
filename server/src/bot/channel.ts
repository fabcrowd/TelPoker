// One connection of the game channel: it proves the session key, watches one table and reports what arrives.
import { tableAuthMessage, TABLE_WS_PATH, type ClientMessage, type ServerMessage } from "@telcoinpoker/shared";
import type { Address } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { reason, type Logger } from "./log";

const PING_MS = 25_000;
/** Without any message for this long the connection counts as dead: every ping is answered. */
const SILENCE_MS = 70_000;

export interface ChannelConfig {
  apiOrigin: string;
  webOrigin: string;
  chainId: number;
  handLedger: Address;
  table: number;
  owner: Address;
  session: PrivateKeyAccount;
  log: Logger;
  /** Everything after the proof of the session key. */
  onMessage: (message: ServerMessage) => void;
}

export interface Channel {
  send(message: ClientMessage): void;
  close(): void;
  /** Settles when the connection has ended. */
  closed: Promise<void>;
}

export function openChannel(config: ChannelConfig): Channel {
  const { apiOrigin, webOrigin, chainId, handLedger, table, owner, session, log } = config;
  const socket = new WebSocket(`${apiOrigin.replace(/^http/, "ws")}${TABLE_WS_PATH}`, { headers: { origin: webOrigin } });
  let heardAt = Date.now();
  let end: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => {
    end = resolve;
  });
  const send = (message: ClientMessage): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const heartbeat = setInterval(() => {
    if (Date.now() - heardAt > SILENCE_MS) return close();
    send({ type: "ping" });
  }, PING_MS);
  const finish = (): void => {
    clearInterval(heartbeat);
    end();
  };
  const close = (): void => {
    socket.close();
    // A socket that never opened, or a peer that is gone, may send no close event.
    finish();
  };

  const prove = async (nonce: string, asked: string): Promise<void> => {
    // Sign only the sign-in text of the configured contract and chain.
    const expected = tableAuthMessage({ chainId, handLedger, nonce });
    if (asked !== expected) {
      log.error({ chainId, handLedger }, "the server serves another chain or contract than this bot is set to");
      return close();
    }
    send({ type: "auth", owner, signature: await session.signMessage({ message: expected }) });
  };

  const receive = async (message: ServerMessage): Promise<void> => {
    if (message.type === "hello") return prove(message.nonce, message.authMessage);
    if (message.type === "authed") send({ type: "watch", table });
    config.onMessage(message);
  };

  socket.addEventListener("message", (event) => {
    heardAt = Date.now();
    void Promise.resolve()
      .then(() => receive(JSON.parse(String(event.data)) as ServerMessage))
      .catch((error: unknown) => log.error({ reason: reason(error) }, "a game channel message failed"));
  });
  socket.addEventListener("error", () => {
    log.warn({}, "the game channel failed");
    finish();
  });
  socket.addEventListener("close", finish);

  return { send, close, closed };
}
