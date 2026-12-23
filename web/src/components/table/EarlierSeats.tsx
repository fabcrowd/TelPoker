"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address } from "viem";
import { exactLabel, balanceText } from "../../lib/table/amounts";
import { forceExitCall, requestLeaveDirectCall, turnTimeoutCall, voidHandCall, type CallData, type ChainContext } from "../../lib/table/chain";
import { earlierSeatsAt, ledgerContext, type EarlierSeat } from "../../lib/table/earlierSeats";
import { chainNowSec, exitStatus, turnTimeoutStatus } from "../../lib/table/exits";
import { forceExitRefusal } from "../../lib/table/forceExit";
import { requestBusy } from "../../lib/table/renewKey";
import { useExitFacts, type ChainExitFacts } from "../../lib/table/useExitFacts";
import type { TxList } from "../../lib/table/useTxList";
import { unitName } from "../../lib/unit";
import type { Eip1193Provider } from "../../lib/wallet";
import styles from "./Table.module.css";

type Action = "leave" | "timeout" | "void" | "force";

const BUTTONS: Record<Action, { text: string; label: string }> = {
  leave: { text: "Leave this seat", label: "Leave seat at earlier table" },
  timeout: { text: "Time out this turn", label: "Time out turn at earlier table" },
  void: { text: "Void stalled hand", label: "Void hand at earlier table" },
  force: { text: "Force exit", label: "Force exit from earlier table" },
};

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

function SeatRow({ seat, i, owner, reader, txs, press, setPress, release, refresh }: RowProps) {
  const at = useMemo(() => ledgerContext(reader, seat.ledger, owner), [reader, seat.ledger, owner]);
  const { readNow, lastHandId: _lastHandId, ...facts } = useExitFacts(at, seat.table, true);
  const [refusal, setRefusal] = useState<string | null>(null);
  const handOpen = facts.handOpen ?? seat.handOpen;
  const leaving = facts.leaving ?? seat.leaving;
  const onChain = press?.call != null && txs.txs.some((t) => t.call === press.call && t.status === "sent" && t.hash !== null);
  // The withdrawal's rule: locked while it waits for a block or is being read back, and for a while on a wallet prompt that never answers.
  const isPending = (p: Press | undefined): boolean => p !== undefined && (p.ended || onChain || requestBusy(p.since, Date.now()));
  const pending = press !== undefined && isPending(press) ? press : null;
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
      await txs.run(BUTTONS[action].label, call);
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
  return (
    <div data-testid={`earlier-seat-row-${i}`}>
      <dt className="t-micro">Seat at table {seat.table} of an earlier deployment</dt>
      <dd>
        <strong className="t-num" data-testid={`earlier-seat-stack-${i}`} title={exactLabel(seat.stack)}>
          {balanceText(seat.stack)}
        </strong>{" "}
        {unitName()}
      </dd>
      <dd className="t-small c-3">Leaving moves this stack to your balance in that earlier vault, where Withdraw sends it to your wallet.</dd>
      {handOpen ? (
        <dd className="t-small c-2" data-testid={`earlier-seat-hand-${i}`}>
          {leaving ? "You asked to leave. Your seat is freed when the hand ends." : "A hand is open at this table. If you are in it, your seat is freed when the hand ends."}{" "}
          {timed.length > 0 ? "The hand has stopped moving, so you can end it from your own wallet." : "If the hand stops moving, a button to end it shows here once the contract's wait is over."}
        </dd>
      ) : null}
      <div className={styles.inline}>
        {actions.map((action) => (
          <button key={action} type="button" className="tp-btn small" onClick={() => void send(action)} disabled={pending !== null} aria-busy={pending?.action === action} data-testid={`earlier-seat-${action}-${i}`}>
            {pending?.action !== action ? BUTTONS[action].text : onChain ? "Waiting for the chain" : pending.call === null || pending.ended ? "Reading the chain" : "Confirm in your wallet"}
          </button>
        ))}
      </div>
      {pending ? (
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
}

/** The owner's seats at tables of earlier deployments, each with its way out. Draws nothing while the chain shows none. */
export function EarlierSeats({ owner, reader, vaults, txs, refreshMs, onChanged }: EarlierSeatsProps) {
  const [seats, setSeats] = useState<EarlierSeat[]>([]);
  // Kept here, not in a row: a row that goes for one failed reading must not forget that its transaction is pending.
  const [presses, setPresses] = useState<Record<string, Press>>({});
  // Readings can overlap: one that started before the newest one kept is dropped, so a seat that was left never comes back.
  const order = useRef({ started: 0, kept: 0 });
  const settled = txs.txs.map((t) => t.status).join(",");
  const read = useCallback(async (): Promise<void> => {
    const mine = ++order.current.started;
    const next = (await Promise.all(vaults.map((vault) => earlierSeatsAt(reader, vault, owner)))).flat();
    if (mine < order.current.kept) return;
    order.current.kept = mine;
    setSeats(next);
  }, [vaults, reader, owner]);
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

  if (seats.length === 0) return null;
  return (
    <div className={styles.balances} data-testid="earlier-seats">
      {seats.map((seat, i) => {
        const key = `${seat.vault}:${seat.table}`;
        return <SeatRow key={key} seat={seat} i={i} owner={owner} reader={reader} txs={txs} press={presses[key]} setPress={(press) => setPress(key, press)} release={(since) => release(key, since)} refresh={refresh} />;
      })}
    </div>
  );
}
