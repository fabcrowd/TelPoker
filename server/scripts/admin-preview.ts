// The admin dashboard on made-up data, to look at and to check (npm run admin:preview -w @telcoinpoker/server). An in-memory
// database, a canned game server, fake balances and chain state, actions on and gifting off. Nothing leaves this machine.
// Log in as "admin" with PASSWORD below. Open it at the printed address: an action's form is taken from that origin only.
// The admin pass is made up too: ADMIN_PREVIEW_HOLDER names the wallet that holds pass 1 and is the issuer.
import { ADIRI_PRESET_ENV, loadTelcoinNetwork } from "@telcoinpoker/shared";
import { buildAdminApp } from "../src/admin/app";
import { AdminActions } from "../src/admin/actions";
import type { BalanceReader } from "../src/admin/balances";
import type { AdminContext } from "../src/admin/context";
import type { ServerStatus } from "../src/admin/serverStatus";
import { MODULES } from "../src/admin/modules";
import { createDb, migrate } from "../src/db";
import { eventsRepo } from "../src/repos/events";
import { seedChainPreview } from "./lib/chainPreview";
import { PREVIEW_PASS, previewPass } from "./lib/passPreview";
import { runSeed } from "./lib/seedData";

if (process.env.NODE_ENV === "production") throw new Error("Refusing to preview when NODE_ENV=production.");

const HOST = "127.0.0.1";
const PORT = Number(process.env.ADMIN_PREVIEW_PORT || 4310);
/** For made-up data on this machine only. admin-check.ts passes its own. */
const PASSWORD = process.env.ADMIN_PREVIEW_PASSWORD || "preview-only-password";
const CHIP = 10n ** 11n;
const NO_KEY = `0x${"0".repeat(40)}`;

const db = createDb("pglite:memory");
await migrate(db);
await runSeed(db, () => undefined);
// The dashboard counts hands played on the chain only, and the sample hands are marked as samples.
await db.query("update hands set source = 'chain'");
// What the chain reader would have stored: the preview reads no chain.
await seedChainPreview(db, `0x${"d1".repeat(20)}`);

async function addressOf(username: string): Promise<string> {
  const [row] = await db.query<{ address: string }>("select address from players where username = $1", [username]);
  if (row === undefined) throw new Error(`the sample data has no player ${username}`);
  return row.address;
}
const [river, ace, bot, muted, excluded, failedClaim, stuckClaim] = (await Promise.all(
  ["river_rat", "ace_hunter", "bluffmaster", "slowroller", "cbet_king", "fold_equity", "stack_attack"].map(addressOf),
)) as [string, string, string, string, string, string, string];

await db.query("update players set excluded_reason = 'self_excluded' where address = $1", [excluded]);
await db.query(
  `insert into faucet_claims (address, amount_wei, nonce, tx_hash, raw_tx, broadcast_at, client_key, created_at, confirmed_at, failed_at) values
   ($1, 1000000000000000000, 1, '0xpreview-confirmed', '0x', now(), 'preview', now() - interval '2 days', now() - interval '2 days', null),
   ($2, 1000000000000000000, 2, '0xpreview-failed', '0x', now(), 'preview', now() - interval '1 day', null, now() - interval '1 day'),
   ($3, 1000000000000000000, 3, '0xpreview-stuck', '0x', now(), 'preview', now() - interval '30 minutes', null, null)`,
  [river, failedClaim, stuckClaim],
);
// Two sign-ins of one player, for the action that ends them.
await db.query("insert into sessions (token_hash, address, expires_at) values ('preview-1', $1, now() + interval '1 day'), ('preview-2', $1, now() + interval '1 day')", [river]);
await db.query("insert into chat_mutes (address, muted_until, muted_by) values ($1, now() + interval '1 day', 'preview')", [muted]);
await db.query(
  `insert into chat_messages (address, body, created_at) values
   ($1, 'Good game, everyone.', now() - interval '20 minutes'),
   ($2, 'Anyone for table 2?', now() - interval '12 minutes'),
   ($3, 'A message from a player who is muted now.', now() - interval '8 minutes'),
   ($1, 'See you tomorrow.', now() - interval '1 minute')`,
  [river, ace, muted],
);

const stack = (n: bigint): string => (n * CHIP).toString();

// Games (PLAN §3.18): a cup that is over, one that is running, and an opening to come. Table 1 is free to plan on.
const HOUR_MS = 60 * 60_000;
const games = eventsRepo(db);
const startMs = Date.now();
const cup = async (name: string, atMs: number) => {
  const event = await games.plan({ table: 9, kind: "tournament", name, startsAtMs: atMs, createdBy: "preview" }, atMs - HOUR_MS);
  await games.markStarted(event.id, atMs);
  return event.id;
};
const finished = await cup("Last week's cup", startMs - 7 * 24 * HOUR_MS);
await games.writeResults(
  finished,
  [river, ace, muted].map((address, i) => ({ address, place: i + 1, reason: i === 0 ? ("won" as const) : ("out_of_chips" as const), chipsWei: i === 0 ? 30_000n * CHIP : 0n, atMs: startMs - 7 * 24 * HOUR_MS + HOUR_MS })),
);
await games.markFinished(finished, startMs - 7 * 24 * HOUR_MS + HOUR_MS);
const running = await cup("Sunday cup", startMs - 20 * 60_000);
await games.writeResults(running, [{ address: muted, place: 3, reason: "out_of_chips", chipsWei: 0n, atMs: startMs - 5 * 60_000 }]);
await games.plan({ table: 2, kind: "open", name: "Friday night", startsAtMs: startMs + 26 * HOUR_MS, createdBy: "preview" }, startMs);
const status: ServerStatus = {
  ready: {
    database: true,
    tables: [{ table: 1, state: "running" }, { table: 2, state: "running" }],
    relayerAddress: `0x${"a".repeat(40)}`,
    relayerBalanceWei: "50000000000000000",
    relayerLow: false,
    faucetAddress: `0x${"f".repeat(40)}`,
    faucetBalanceWei: "25000000000000000000",
  },
  claimWei: "1000000000000000000",
  tables: [
    {
      id: 1, name: "Table 1", smallBlind: stack(5_000n), bigBlind: stack(10_000n), maxSeats: 6, status: "running", handInPlay: true, pot: stack(35_000n),
      seats: [{ seat: 0, username: "river_rat", stack: stack(200_000n), bot: false }, { seat: 1, username: "bluffmaster", stack: stack(180_000n), bot: true }, { seat: 3, username: "ace_hunter", stack: stack(240_000n), bot: false }],
      stats: { handsSettled: 42, handsPerHour: 55 },
    },
    {
      id: 2, name: "Table 2", smallBlind: stack(50_000n), bigBlind: stack(100_000n), maxSeats: 6, status: "running", handInPlay: false, pot: null,
      seats: [{ seat: 2, username: "nutflush", stack: stack(2_000_000n), bot: false }],
      stats: { handsSettled: 7, handsPerHour: null },
    },
    {
      id: 9, name: "Table 9", smallBlind: stack(200n), bigBlind: stack(400n), maxSeats: 6, status: "running", handInPlay: false, pot: null,
      seats: [{ seat: 0, username: "river_rat", stack: stack(14_000n), bot: false }, { seat: 2, username: "ace_hunter", stack: stack(16_000n), bot: false }],
      stats: { handsSettled: 18, handsPerHour: null },
    },
  ],
};

/** Made up from the address, so that it is the same at every look. */
const balances: BalanceReader = async (addresses) =>
  new Map(addresses.map((a) => [a, { wallet: BigInt(`0x${a.slice(-4)}`) * CHIP, lobby: BigInt(`0x${a.slice(-2)}`) * 1_000n * CHIP }]));

/** Every player has a session key until tomorrow, except ace_hunter, who has none (the zero address, as a chain says it). */
const tomorrow = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
const playerChain: NonNullable<AdminContext["playerChain"]> = async (address) => ({
  sessionKey: address === ace ? NO_KEY : `0x5e55${address.slice(6)}`,
  sessionKeyExpiry: address === ace ? 0 : tomorrow,
  flags: 0,
  paused: false,
});

const origin = `http://${HOST}:${PORT}`;
const app = buildAdminApp({
  db,
  username: "admin",
  password: PASSWORD,
  adminPass: { reader: previewPass(process.env.ADMIN_PREVIEW_HOLDER || `0x${"ab".repeat(20)}`), address: PREVIEW_PASS, network: loadTelcoinNetwork(ADIRI_PRESET_ENV), webOrigin: origin, db },
  serverUrl: "http://unused",
  houseBots: new Set([bot]),
  balances,
  playerChain,
  systemChips: async () => ({ vault: 2_065_912n * 10n ** 12n, ledger: 2_484n * 10n ** 12n }),
  actions: { log: new AdminActions(db), webOrigin: origin },
  modules: MODULES,
  serverStatus: async () => status,
});

const stop = async (): Promise<void> => {
  await app.close();
  await db.close();
  process.exit(0);
};
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());

await app.listen({ host: HOST, port: PORT });
process.stdout.write(`admin preview ready at ${origin}/admin\n`);
