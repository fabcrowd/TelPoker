// What a page module gets. A module is a function that adds its routes to the app; app.ts calls each one once, after its
// own routes, and every request to them has passed the login: the password or a wallet with an admin pass.
import type { TelcoinNetwork } from "@telcoinpoker/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "../db/types";
import type { AdminActions } from "./actions";
import type { Html } from "./html";
import type { BalanceReader } from "./balances";
import type { PassReader } from "./pass/chain";
import type { AdminQueries } from "./queries";
import type { ServerStatus } from "./serverStatus";
import type { TableNumbers } from "./tables";

/** What the chain says about one player. A null field could not be read. */
export interface PlayerChainState {
  sessionKey: string | null;
  /** Seconds since the epoch. */
  sessionKeyExpiry: number | null;
  flags: number | null;
  paused: boolean | null;
}

export interface AdminContext {
  /** Set to read-only transactions. Writes go through `actions`. */
  db: Db;
  queries: AdminQueries;
  houseBots: ReadonlySet<string>;
  /** Empty without TABLE_NUMBERS. */
  tableNumbers: TableNumbers;
  /** Missing when balances are not shown. */
  balances?: BalanceReader;
  /** Missing when a player's chain state is not shown. */
  playerChain?: (address: string) => Promise<PlayerChainState | null>;
  /** What the two contracts hold, in wei: the vault (the sum of the lobby balances) and the ledger (stacks, pots, rake and fees not yet paid out). Missing when not shown; null when it could not be read. */
  systemChips?: () => Promise<{ vault: bigint; ledger: bigint } | null>;
  status(): Promise<ServerStatus>;
  now(): number;
  /** Null when actions are off. */
  actions: AdminActions | null;
  /** The only origin that may send an action's form; null when actions are off. */
  webOrigin: string | null;
  /** The wallet's address (lower case) for a wallet session. For the password, "password:" and its user name, or "password:operator" when it has none. */
  operator(req: FastifyRequest): string;
  /** Missing without a pass contract. `network` is the public one, for the person's wallet. */
  adminPass?: { reader: PassReader; address: string; network: TelcoinNetwork };
}

export type PageModule = (app: FastifyInstance, ctx: AdminContext) => void;

/** What a profile tells a section that another module adds to it. */
export interface ProfilePlayer {
  /** Lower case. */
  address: string;
  username: string;
  excludedReason: string | null;
}

/** A part of the player profile that another module draws, such as the support actions. */
/** `query` is the profile request's query string, so that a section can say how its last action ended. */
export type ProfileSection = (ctx: AdminContext, player: ProfilePlayer, query: Readonly<Record<string, string>>) => Promise<Html>;
