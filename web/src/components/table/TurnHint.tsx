import type { LegalView } from "@telcoinpoker/shared";
import { isOpenBet } from "../../lib/table/betMath";
import styles from "./Table.module.css";
import { Disclosure } from "./Term";
import termStyles from "./Term.module.css";
import { TERMS } from "./terms";

export interface TurnHintProps {
  legal: LegalView;
  /** What the player still holds: a call of all of it is an all-in. */
  stack: bigint;
  betToMatch: bigint;
  /** The page's own way of writing an amount. */
  amount: (wei: bigint) => string;
  /** The "Explain my options" setting. */
  enabled: boolean;
  /** Less than a third of the turn's time is left. */
  timeLow: boolean;
  onHide: () => void;
  /** "block": the column beside the action bar. "line": the bar's message line. "help": a "?" button that opens the sentence (phones). */
  form?: "block" | "line" | "help";
  /** An upright phone has no room for the pot odds beside the hand's name: the "?" opens them ("25.0%"). */
  potOdds?: string | null;
}

function words({ legal, stack, betToMatch, amount, timeLow }: TurnHintProps): string {
  // The engine checks on a timeout when that is legal and folds otherwise; the server removes a seat after two such hands in a row.
  if (timeLow) return `If time runs out, you ${legal.check ? "check" : "fold"}. Two timed-out hands in a row remove you from your seat.`;
  const canRaise = legal.raiseMin !== null && legal.raiseMax !== null;
  if (legal.check) return `Check is free: no need to fold.${canRaise ? (isOpenBet(betToMatch) ? " Raise puts more chips in the pot." : " Bet puts chips in the pot.") : ""}`;
  if (legal.call === null) return "Fold gives up this hand.";
  const call = BigInt(legal.call);
  if (call >= stack) return `Call puts in your whole stack, ${amount(call)}. Fold gives up this hand.`;
  return `Call puts in ${amount(call)} to stay in.${canRaise ? " Raise bets more." : ""} Fold gives up this hand.`;
}

/** The pressed button goes away with the hint. The focus moves to the group of the action buttons, never to a button:
 *  a held or repeated key on "Hide tips" must not fold or bet. */
function hideTips(page: Document, onHide: () => void): void {
  onHide();
  const actions = page.querySelector<HTMLElement>('[data-testid="action-bar"] .tp-actions');
  if (!actions) return;
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", "Your actions");
  actions.tabIndex = -1;
  actions.focus();
}

/** One plain line that says what the buttons do in this spot. */
export function TurnHint(props: TurnHintProps) {
  const form = props.form ?? "block";
  if (!props.enabled) return null;
  const hide = (
    <button type="button" className={styles.tipHide} onClick={(event) => hideTips(event.currentTarget.ownerDocument, props.onHide)} data-testid="turn-hint-hide">
      Hide tips
    </button>
  );
  if (form === "help") {
    return (
      <Disclosure
        name="help"
        label="What do these buttons do?"
        className={termStyles.help}
        above
        body={
          <span className={styles.tipPop}>
            <span data-testid="turn-hint-text">{words(props)}</span>
            {props.potOdds ? <span data-testid="turn-hint-odds">{`Pot odds ${props.potOdds}. ${TERMS["pot-odds"]}`}</span> : null}
            {hide}
          </span>
        }
      >
        ?
      </Disclosure>
    );
  }
  return (
    <div className={form === "line" ? styles.tipLine : styles.tip} data-testid="turn-hint">
      <p className="c-2" data-testid="turn-hint-text">
        {words(props)}
      </p>
      {hide}
    </div>
  );
}
