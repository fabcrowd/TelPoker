"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LobbyTableView } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { loadTables } from "../../lib/lobby/load";
import { tableNumber } from "../../lib/tableNumbers";
import { exactLabel, balanceText, shortAddress } from "../../lib/table/amounts";
import { forceExitCall, requestLeaveDirectCall, turnTimeoutCall, voidHandCall, type CallData, type ChainContext } from "../../lib/table/chain";
import { earlierSeatsAt, keepUnread, ledgerContext, replacedSeatAt, type EarlierSeat } from "../../lib/table/earlierSeats";
import { chainNowSec, exitStatus, turnTimeoutStatus } from "../../lib/table/exits";
import { forceExitRefusal } from "../../lib/table/forceExit";
import { requestBusy } from "../../lib/table/renewKey";
import { useExitFacts, type ChainExitFacts } from "../../lib/table/useExitFacts";
import { EARLIER_SEAT_LABELS } from "../../lib/table/tx";
import type { TxList } from "../../lib/table/useTxList";
import { unitName } from "../../lib/unit";
import { REJECTED_MESSAGE, type Eip1193Provider } from "../../lib/wallet";
import styles from "./Table.module.css";

type Action = "leave" | "timeout" | "void" | "force";

const BUTTONS: Record<Action, string> = { leave: "Leave this seat", timeout: "Time out this turn", void: "Void stalled hand", force: "Force exit" };
const ACTIONS = Object.keys(BUTTONS) as Action[];

/** The press in flight for one seat. */
interface Press {
  since: number;
  action: Action;
  call: CallData | null;
  /** The transaction has ended and the seat is being read again. */
  ended: boolean;
}

/** The timed exits the chain's facts permit now. Only what is known to be due: an unknown fact offers nothing, as it could revert. */
function timedExits(facts: ChainExitFacts): Action[] {
  const nowSec = facts.offsetMs === null ? null : chainNowSec(facts.offsetMs);
  if (!facts.handOpen) return [];
  if (turnTimeoutStatus({ ...facts, nowSec }).state === "due") return ["timeout"];
  const status = exitStatus({ ...facts, nowSec });
  if (status.state !== "due") return [];
  return facts.leaving === true && forceExitRefusal(facts, status) === null ? ["void", "force"] : ["void"];
}

/** The call for a timed exit from facts read at the press, or why nothing is sent. */
function timedCall(action: Action, at: ChainContext, table: number, facts: ChainExitFacts | null): CallData | string {
  if (facts === null || !facts.handId) return "The chain could not be read, or the hand is over. Nothing was sent.";
  if (!timedExits(facts).includes(action)) return "The table changed before your press. Nothing was sent.";
  if (action === "force") return forceExitCall(at, table);
  return action === "void" ? voidHandCall(at, facts.handId) : turnTimeoutCall(at, facts.handId);
}

interface RowProps {
  seat: EarlierSeat;
  i: number;
  owner: Address;
  reader: Eip1193Provider;
  txs: TxList;
  press: Press | undefined;
  setPress: (press: Press) => void;
  /** Unlocks the seat, unless a later press owns the lock by now (this one's wallet prompt had expired). */
  release: (since: number) => void;
  /** Reads the seats and the vault balances again. */
  refresh: () => Promise<void>;
}

function SeatRow({ seat, number, replaced, i, owner, reader, txs, press, setPress, release, refresh }: RowProps & { number: number; replaced: boolean }) {
  const at = useMemo(() => ledgerContext(reader, seat.ledger, owner), [reader, seat.ledger, owner]);
  const { readNow, lastHandId: _lastHandId, ...facts } = useExitFacts(at, seat.table, true);
  const [refusal, setRefusal] = useState<string | null>(null);
  const handOpen = facts.handOpen ?? seat.handOpen;
  const leaving = facts.leaving ?? seat.leaving;
  // Names the seat in a transaction's label. The label is all that ties a record to its row once the row's own press is gone: after a
  // reload, or after the panel remounted for another account and back. The list is the account's own.
  const which = `: table ${number}, vault ${shortAddress(seat.vault)}`;
  // A record sent before the table list was read names the id.
  const byId = `: table ${seat.table}, vault ${shortAddress(seat.vault)}`;
  // This seat's transaction waiting for a block. One canceled or replaced in the wallet (`unwatched`) gets no receipt and does not count.
  const waiting = txs.txs.find((t) => t.status === "sent" && t.hash !== null && !t.unwatched && (t.label.endsWith(which) || t.label.endsWith(byId)));
  const onChain = waiting !== undefined;
  // The withdrawal's rule: locked while it waits for a block or is being read back, and for a while on a wallet prompt that never answers.
  const isPending = (p: Press | undefined): boolean =>
    onChain || (p !== undefined && !txs.txs.some((t) => t.call === p.call && t.unwatched) && (p.ended || requestBusy(p.since, Date.now())));
  const sent = ACTIONS.find((a) => waiting?.label.startsWith(EARLIER_SEAT_LABELS[a]));
  const busy = isPending(press) ? (sent ?? press?.action ?? null) : null;
  const inFlight = useRef(press);
  inFlight.current = press;

  async function send(action: Action): Promise<void> {
    if (isPending(inFlight.current)) return;
    let mine: Press = { since: Date.now(), action, call: null, ended: false };
    const hold = (next: Press): void => {
      mine = next;
      inFlight.current = next;
      setPress(next);
    };
    hold(mine);
    setRefusal(null);
    try {
      // The leave request is never held back by a read: players can always get out. The timed exits have to be due now.
      const call = action === "leave" ? requestLeaveDirectCall(at, seat.table) : timedCall(action, at, seat.table, await readNow());
      if (typeof call === "string") return setRefusal(call);
      hold({ ...mine, call });
      const outcome = await txs.runOutcome(`${EARLIER_SEAT_LABELS[action]}${which}`, call);
      // A replaced transaction ends only when its watch does, by which time a later press may own the seat.
      if (inFlight.current?.since !== mine.since) return;
      // Nothing was sent or the chain refused it: unlock at once. A read may never answer, and the seat is as it was.
      if (outcome === "rejected" || outcome === "failed") {
        setRefusal(outcome === "rejected" ? REJECTED_MESSAGE : "That did not go through. Try again.");
        void Promise.all([refresh(), readNow()]);
        return;
      }
      hold({ ...mine, ended: true });
      // Unlock only on a reading made after the receipt.
      await Promise.all([refresh(), readNow()]);
    } finally {
      if (inFlight.current?.since === mine.since) inFlight.current = undefined;
      release(mine.since);
    }
  }

  const timed = timedExits(facts);
  const actions: Action[] = leaving ? timed : ["leave", ...timed];
  // Without the table's waits (a deployment whose config this page cannot decode) no timed exit ever shows, so none is promised.
  const waitsKnown = facts.phase !== null && facts.actTimeout !== null && facts.seedTimeout !== null && facts.settleTimeout !== null;
  const handText = (): string => {
    const asked = leaving ? "You asked to leave. " : "";
    if (handOpen === null) return `${asked}The page cannot read whether a hand is open at this table.${leaving ? "" : " Leaving marks your seat, or frees it at once if you are not in a hand."}`;
    const freed = leaving ? "Your seat is freed when the hand ends." : "A hand is open at this table. If you are in it, your seat is freed when the hand ends.";
    if (timed.length > 0) return `${asked}${freed} The hand has stopped moving, so you can end it from your own wallet.`;
    return `${asked}${freed} ${waitsKnown ? "If the hand stops moving, a button to end it shows here once the contract's wait is over." : "The page cannot read this table's waits, so it offers no button to end the hand."}`;
  };
  return (
    <div data-testid={`earlier-seat-row-${i}`}>
      <dt className="t-micro">{replaced ? `Your seat at the old table ${number}` : `Seat at table ${number} of an earlier deployment`}</dt>
      <dd>
        <strong className="t-num" data-testid={`earlier-seat-stack-${i}`} title={exactLabel(seat.stack)}>
          {balanceText(seat.stack)}
        </strong>{" "}
        {unitName()}
      </dd>
      <dd className="t-small c-3">{replaced ? "Leaving moves this stack to your lobby balance, where Withdraw in the cashier sends it to your wallet." : "Leaving moves this stack to your balance in that earlier vault, where Withdraw sends it to your wallet."}</dd>
      {seat.stale ? (
        <dd className="t-small c-amber" data-testid={`earlier-seat-stale-${i}`}>
          Not updated: the last read failed.
        </dd>
      ) : null}
      {handOpen !== false ? (
        <dd className="t-small c-2" data-testid={`earlier-seat-hand-${i}`}>
          {handText()}
        </dd>
      ) : null}
      <div className={styles.inline}>
        {actions.map((action) => (
          <button key={action} type="button" className="tp-btn small" onClick={() => void send(action)} disabled={busy !== null} aria-busy={busy === action} data-testid={`earlier-seat-${action}-${i}`}>
            {busy !== action ? BUTTONS[action] : onChain ? "Waiting for the chain" : press?.call === null || press?.ended ? "Reading the chain" : "Confirm in your wallet"}
          </button>
        ))}
      </div>
      {busy !== null ? (
        <span className="t-small c-2" role="status" data-testid={`earlier-seat-pending-${i}`}>
          Pending. It is not sent twice while it is pending.
        </span>
      ) : null}
      {refusal !== null ? (
        <span className="t-small c-coral" role="status" data-testid={`earlier-seat-result-${i}`}>
          {refusal}
        </span>
      ) : null}
    </div>
  );
}

export interface EarlierSeatsProps {
  owner: Address;
  reader: Eip1193Provider;
  vaults: Address[];
  txs: TxList;
  refreshMs: number;
  /** Reads the vault balances again, after a transaction that may have moved a stack into one. */
  onChanged: () => Promise<void>;
  /** Looks at this one table of a ledger still in use, in place of the vaults' tables: it has been replaced. `vaults` then names its vault. */
  replaced?: { ledger: Address; table: number };
}

const REPLACED_REFRESH_MS = 10_000;

/** On a replacement's page: the owner's seat still at the table it replaced, in the same ledger, with the same ways out. */
export function ReplacedSeat({ vault, ledger, table, ...rest }: Pick<EarlierSeatsProps, "owner" | "reader" | "txs" | "onChanged"> & { vault: Address; ledger: Address; table: number }) {
  const vaults = useMemo(() => [vault], [vault]);
  const replaced = useMemo(() => ({ ledger, table }), [ledger, table]);
  return <EarlierSeats key={`${rest.owner}:${table}`} {...rest} vaults={vaults} replaced={replaced} refreshMs={REPLACED_REFRESH_MS} />;
}

/** The owner's seats at tables of earlier deployments, each with its way out. Draws nothing while the chain shows none. */
export function EarlierSeats({ owner, reader, vaults, txs, refreshMs, onChanged, replaced }: EarlierSeatsProps) {
  const [seats, setSeats] = useState<EarlierSeat[]>([]);
  // For a replaced table: the last read failed, which says nothing about a seat.
  const [unread, setUnread] = useState(false);
  const oldTable = replaced?.table;
  const oldLedger = replaced?.ledger;
  // Kept here, not in a row: a row that goes for one failed reading must not forget that its transaction is pending.
  const [presses, setPresses] = useState<Record<string, Press>>({});
  // Readings can overlap: one that started before the newest one kept is dropped, so a seat that was left never comes back.
  const order = useRef({ started: 0, kept: 0 });
  const settled = txs.txs.map((t) => t.status).join(",");
  const read = useCallback(async (): Promise<void> => {
    const mine = ++order.current.started;
    const scans = await Promise.all(vaults.map((vault) => (oldTable === undefined || oldLedger === undefined ? earlierSeatsAt(reader, vault, owner) : replacedSeatAt(reader, vault, oldLedger, oldTable, owner))));
    if (mine < order.current.kept) return;
    order.current.kept = mine;
    setUnread(oldTable !== undefined && scans.some((scan) => scan.unread === "all" || scan.unread.length > 0));
    // Only a successful read removes a row: whatever could not be read keeps what was last known.
    setSeats((known) => scans.flatMap((scan) => keepUnread(scan, known)));
  }, [vaults, reader, owner, oldTable, oldLedger]);
  useEffect(() => {
    void read();
    const timer = setInterval(() => void read(), refreshMs);
    return () => clearInterval(timer);
  }, [read, settled, refreshMs]);

  const refresh = async (): Promise<void> => {
    await Promise.all([read(), onChanged()]);
  };
  const setPress = (key: string, press: Press): void => setPresses((all) => ({ ...all, [key]: press }));
  const release = (key: string, since: number): void =>
    setPresses((all) => {
      if (all[key]?.since !== since) return all;
      const { [key]: _ended, ...rest } = all;
      return rest;
    });

  // The numbers people know the tables by, asked for once there is a seat to name. Without the list a table goes by its id.
  const [listed, setListed] = useState<readonly LobbyTableView[]>([]);
  const found = seats.length > 0;
  useEffect(() => {
    if (!found) return;
    let gone = false;
    void loadTables().then(
      (tables) => {
        if (!gone) setListed(tables);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [found]);

  if (seats.length === 0) {
    return unread ? (
      <p className="t-small c-amber" role="status" data-testid="replaced-unread">
        The page could not check whether you still have a seat at the old table {tableNumber(oldTable!, listed)}. It tries again by itself.
      </p>
    ) : null;
  }
  return (
    <div className={styles.balances} data-testid="earlier-seats">
      {seats.map((seat, i) => {
        const key = `${seat.vault}:${seat.table}`;
        return <SeatRow key={key} seat={seat} number={tableNumber(seat.table, listed)} replaced={oldTable !== undefined} i={i} owner={owner} reader={reader} txs={txs} press={presses[key]} setPress={(press) => setPress(key, press)} release={(since) => release(key, since)} refresh={refresh} />;
      })}
    </div>
  );
}
