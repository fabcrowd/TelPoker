import { unitName } from "../../lib/unit";
import Link from "next/link";
import type { StepState } from "../../lib/onboarding/steps";
import styles from "./GetStarted.module.css";
import { Step } from "./Step";

export function PlayStep({ state, seatedAt, pickHref, ready }: { state: StepState; seatedAt: number | null; pickHref: string; ready: boolean }) {
  return (
    <Step id="play" state={state} title="Play">
      <p>{seatedAt === null ? `Add ${unitName()} in a table's cashier and pick a free seat.` : "You are seated."}</p>
      <div className={styles.actions}>
        {seatedAt === null ? (
          <Link href={pickHref} className={ready ? "btn" : "btn btn-secondary"}>
            {pickHref.startsWith("/table/") ? "Go to a table" : "Pick a table"}
          </Link>
        ) : (
          <Link href={`/table/${seatedAt}`} className="btn btn-secondary">
            Return to your seat
          </Link>
        )}
      </div>
    </Step>
  );
}
