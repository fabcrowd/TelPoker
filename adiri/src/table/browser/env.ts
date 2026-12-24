import { portOffset } from "../../ports.js";

// Local ports of the browser run: 4200 and 3200 unless `TP_PORT_OFFSET` moves them. They differ from the existing e2e (web 3100, server 4100) and from the fork (8547).
export const SERVER_PORT = 4200 + portOffset();
export const WEB_PORT = 3200 + portOffset();
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
export const API_ORIGIN = `http://127.0.0.1:${SERVER_PORT}`;
export const WS_URL = `ws://127.0.0.1:${SERVER_PORT}/ws`;
export const TABLE_ID = 1;

export const PLAYER_NAMES = ["tel_ann", "tel_bob", "tel_cy"] as const;
export const PLAYER_COUNTRIES = ["US", "NL", "DE"] as const;

/** The server's pause between a settled hand and the next (the page holds the finished hand about as long). Positive: the server refuses 0. */
export const HAND_GAP_SECONDS = { scripted: 1, play: 4 } as const;
