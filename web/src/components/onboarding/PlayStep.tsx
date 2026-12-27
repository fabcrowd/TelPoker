import { unitName } from "../../lib/unit";
import Link from "next/link";
import type { StepState } from "../../lib/onboarding/steps";
import styles from "./GetStarted.module.css";
import { Step } from "./Step";

export function PlayStep({ state, seatedAt, seatHeld, pickHref, ready, open, intoLobby = false }: { state: StepState; seatedAt: number | null; seatHeld: boolean; pickHref: string; ready: boolean; open: boolean; intoLobby?: boolean }) {
  // The way back to a seat works now, so it shows whichever step is open.
  const back =
    seatedAt === null ? null : (
      <div className={styles.actions}>
        <Link href={`/table/${seatedAt}`} className="btn btn-secondary">
          Return to your seat
        </Link>
      </div>
    );
  return (
    // What a seat is now is a status, not an explanation: it shows whichever step is open.
    <Step id="play" state={state} title="Play" open={open} before={seatedAt === null ? null : <p>{seatHeld ? "A seat is held for you." : "You are seated."}</p>} always={back}>
      {seatedAt === null ? <p>{intoLobby ? "Pick a free seat." : `Add ${unitName()} in a table's cashier and pick a free seat.`}</p> : null}
      {seatedAt === null ? (
        <div className={styles.actions}>
          <Link href={pickHref} className={ready ? "btn" : "btn btn-secondary"}>
            {pickHref.startsWith("/table/") ? "Go to a table" : "Pick a table"}
          </Link>
        </div>
      ) : null}
    </Step>
  );
}
