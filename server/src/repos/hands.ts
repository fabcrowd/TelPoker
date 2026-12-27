import type { MyHandView } from "@telcoinpoker/shared";
import type { Db } from "../db/types";
import type { HandSource } from "./stats";

/** The last hand of a page: the next page starts after it. */
export interface HandCursor {
  endedAt: Date;
  handId: string;
}

export interface MyHandsPage {
  hands: MyHandView[];
  /** Null on the last page. */
  nextBefore: string | null;
}

/** The characters of chain and seed hand ids, so that nothing the database refuses in a text parameter gets through. */
const CURSOR_HAND_ID = /^[A-Za-z0-9:-]{1,100}$/;
/** Four-digit years only: the database refuses some of the other dates that JavaScript writes. */
const CURSOR_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** Room for the longest date and hand id above, in base64url. */
const CURSOR_LENGTH = 200;

const encodeHandCursor = ({ endedAt, handId }: HandCursor): string =>
  Buffer.from(`${endedAt.toISOString()}|${handId}`).toString("base64url");

/** Null for anything that is not a cursor this file wrote. */
export function decodeHandCursor(cursor: string): HandCursor | null {
  if (cursor.length > CURSOR_LENGTH) return null;
  const text = Buffer.from(cursor, "base64url").toString("utf8");
  const cut = text.indexOf("|");
  if (cut < 0) return null;
  const at = text.slice(0, cut);
  const handId = text.slice(cut + 1);
  const endedAt = new Date(at);
  // `getTime() >= 0` is 1970 on, and false for a date that does not parse.
  if (!CURSOR_DATE.test(at) || !(endedAt.getTime() >= 0) || endedAt.toISOString() !== at || !CURSOR_HAND_ID.test(handId)) return null;
  return { endedAt, handId };
}

const cards = (text: string): number[] => (text === "" ? [] : text.split(",").map(Number));

/** The part of an id after its last colon: ids are `chainId:ledger:n`. */
const lastPart = (id: string): string => id.slice(id.lastIndexOf(":") + 1);

export const tableNumber = (tableId: string): number | null => {
  const n = lastPart(tableId);
  return tableId.includes(":") && /^\d{1,9}$/.test(n) ? Number(n) : null;
};

interface RawHand {
  hand_id: string;
  table_id: string;
  ended_at: Date;
  net_wei: string;
  big_blind_wei: string;
  hole_cards: string | null;
  board: string | null;
  settle_tx_hash: string | null;
  source: HandSource;
}

/** The number people know the table by: a replacement table's hands show the number of the one it replaced. */
export const shownTableNumber = (tableId: string, numbers: ReadonlyMap<number, number>): number | null => {
  const id = tableNumber(tableId);
  return id === null ? null : (numbers.get(id) ?? id);
};

const toView = (r: RawHand, numbers: ReadonlyMap<number, number>): MyHandView => ({
  handId: r.hand_id,
  handNumber: lastPart(r.hand_id),
  tableId: r.table_id,
  tableNumber: shownTableNumber(r.table_id, numbers),
  endedAt: r.ended_at.toISOString(),
  netWei: r.net_wei,
  bigBlindWei: r.big_blind_wei,
  holeCards: r.hole_cards === null ? null : (cards(r.hole_cards) as [number, number]),
  board: r.board === null ? null : cards(r.board),
  settleTxHash: r.settle_tx_hash,
  source: r.source,
});

export function handsRepo(db: Db, numbers: ReadonlyMap<number, number> = new Map()) {
  return {
    /** The hands of this address only, newest first; hands of the same moment go by hand id, a longer id first, so that 12 is before 9. */
    async myHands(address: string, limit: number, before: HandCursor | null): Promise<MyHandsPage> {
      const params: unknown[] = [address.toLowerCase(), limit + 1];
      if (before !== null) params.push(before.endedAt.toISOString(), before.handId);
      const rows = await db.query<RawHand>(
        `select h.hand_id, h.table_id, f.ended_at, f.net_wei::text as net_wei, h.big_blind_wei::text as big_blind_wei,
                f.hole_cards, h.board, h.settle_tx_hash, h.source
         from player_hand_facts f join hands h on h.hand_id = f.hand_id
         where f.address = $1 ${before === null ? "" : "and (f.ended_at, length(f.hand_id), f.hand_id) < ($3::timestamptz, length($4::text), $4::text)"}
         order by f.ended_at desc, length(f.hand_id) desc, f.hand_id desc
         limit $2::int`,
        params,
      );
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return {
        hands: page.map((r) => toView(r, numbers)),
        nextBefore: rows.length > limit && last ? encodeHandCursor({ endedAt: last.ended_at, handId: last.hand_id }) : null,
      };
    },
  };
}
