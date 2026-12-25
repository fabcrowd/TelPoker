// Two weeks of made-up chain activity for the dashboard's local preview. No randomness: the same `now` gives the same rows.
import type { Db } from "../../src/db/types";
import { setReceipt, writeRange, type StoredLog } from "../../src/admin/chain/store";

const DAYS = 14;
const DAY_MS = 86_400_000;
/** The last transactions get no receipt, as when the reader is still catching up. */
const WAITING = 25;
const CHIP = 100_000_000_000n;
const FEE = 2n * CHIP;

const account = (n: number): string => `0x${n.toString(16).padStart(40, "0")}`;
const RELAYER = account(0x4e1a);
const PLAYERS = Array.from({ length: 9 }, (_, i) => account(0x1000 + i));
const player = (n: number): string => PLAYERS[n % PLAYERS.length] ?? account(0x1000);

type Event = Partial<StoredLog> & { event: string };

export async function seedChainPreview(db: Db, vault: string, now: number = Date.now()): Promise<void> {
  const logs: StoredLog[] = [];
  const senders: { txHash: string; from: string; gas: bigint }[] = [];
  let at = 0;
  let block = 1000n;
  const tx = (from: string, events: Event[]): void => {
    const txHash = `0x${(senders.length + 1).toString(16).padStart(64, "0")}`;
    block += 6n;
    at += 30_000;
    events.forEach((e, logIndex) =>
      logs.push({ contract: "ledger", tableId: null, handId: null, player: null, seat: null, amount: null, ...e, blockNumber: block, logIndex, txHash, blockTime: new Date(at) }),
    );
    senders.push({ txHash, from, gas: 45_000n + BigInt((senders.length * 7919) % 50_000) });
  };

  let hand = 0;
  for (let day = 0; day < DAYS; day++) {
    // Each day's activity ends well before the same time of day as `now`, so that nothing lies in the future.
    at = now - (DAYS - 1 - day) * DAY_MS - 3 * 3_600_000;
    const owner = player(day);
    if (day === 0) {
      tx(RELAYER, [{ event: "TableVaultSet", contract: "vault" }]);
      tx(RELAYER, [{ event: "TableCreated", tableId: 1 }]);
    }
    tx(owner, [{ event: "Deposited", contract: "vault", player: owner, amount: 500n * CHIP }, { event: "SessionKeyAuthorized", contract: "vault", player: owner }]);
    tx(owner, [{ event: "SessionKeyAuthorized", contract: "vault", player: owner }]);
    tx(RELAYER, [{ event: "NonceUsed", contract: "vault", player: owner }, { event: "BoughtIn", tableId: 1, seat: 0, player: owner, amount: 200n * CHIP }]);

    for (let i = 0; i < 2 + (day % 3); i++) {
      const handId = BigInt(++hand);
      const owners = [player(hand), player(hand + 1), player(hand + 2)];
      tx(RELAYER, [{ event: "HandOpened", tableId: hand % 3 === 0 ? 2 : 1, handId, owners }]);
      tx(RELAYER, [{ event: "HandStarted", handId }, { event: "HandFeeCharged", handId, amount: 3n * FEE }]);
      tx(RELAYER, [{ event: "BlindPosted", handId, seat: 0, amount: 1n * CHIP }]);
      tx(RELAYER, [{ event: "BlindPosted", handId, seat: 1, amount: 2n * CHIP }]);
      tx(RELAYER, [{ event: "StreetDealt", handId }]);
      for (let seat = 0; seat < 3 + (hand % 4); seat++) tx(RELAYER, [{ event: "Acted", handId, seat: seat % 3, amount: 2n * CHIP }]);
      if (hand % 11 === 0) tx(RELAYER, [{ event: "HandVoided", handId }, { event: "HandFeeRefunded", handId, amount: 3n * FEE }]);
      else tx(RELAYER, [{ event: "HandSettled", handId, amount: BigInt(1 + (hand % 5)) * CHIP }]);
    }

    const out: Event[] = [
      { event: "SeatPaid", tableId: 1, seat: 0, player: owner, amount: 180n * CHIP },
      { event: "CreditedFromTable", contract: "vault", player: owner, amount: 180n * CHIP },
    ];
    tx(RELAYER, [{ event: "LeaveRequested", tableId: 1, seat: 0, player: owner }, ...out]);
    tx(owner, [{ event: "Withdrawn", contract: "vault", player: owner, amount: 120n * CHIP }]);
    if (day % 3 === 2) {
      tx(RELAYER, [{ event: "RakeSwept", tableId: 1, amount: 12n * CHIP }]);
      tx(RELAYER, [{ event: "HandFeesClaimed", tableId: 1, amount: 40n * CHIP }]);
    }
    if (day === 6) tx(owner, [{ event: "NonceCancelled", contract: "vault", player: owner }]);
  }

  const first = logs[0]?.blockNumber ?? 0n;
  const cursor = { vault, ledger: account(0x1ed6), registry: account(0x4e6), firstBlock: first, nextBlock: block + 1n, headBlock: block + 1n, readAt: new Date(now) };
  await writeRange(db, cursor, logs);
  for (const { txHash, from, gas } of senders.slice(0, -WAITING)) await setReceipt(db, vault, txHash, { gasUsed: gas, gasPrice: 7n, from });
}
