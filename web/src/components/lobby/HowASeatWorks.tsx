import { unitName } from "../../lib/unit";
import { Fold } from "../Fold";
import { KeyIcon, LeaveIcon, SeatIcon } from "./icons";
import styles from "./Lobby.module.css";

// Each sentence states what PLAN 3.12 and the table page do; change them together.
const steps = (unit: string) => [
  {
    icon: <SeatIcon />,
    title: "Pick a seat and an amount",
    text: `Choose a free seat at the table and a buy-in between its minimum and maximum. The first time, you add ${unit} to your lobby balance and set up a session key from your own wallet, in the cashier.`,
  },
  {
    icon: <KeyIcon />,
    title: "Buy in with one signature",
    text: `Your session key signs, so no wallet window opens. The buy-in moves ${unit} from your lobby balance to the table's contract.`,
  },
  {
    icon: <LeaveIcon />,
    title: "Leave when you like",
    text: "Your stack returns to your lobby balance: at once between hands, or when the hand ends if you are in one. Only you can withdraw it, to your own wallet.",
  },
];

export function HowASeatWorks() {
  return (
    <section className={`${styles.panel} ${styles.how}`} aria-label="How a seat works">
      <Fold summary={<h2 className={styles.h2}>How a seat works</h2>}>
        <ul className={styles.steps}>
          {steps(unitName()).map(({ icon, title, text }) => (
            <li key={title}>
              <span className={styles.stepIcon}>{icon}</span>
              <div>
                <h3 className={styles.h3}>{title}</h3>
                <p className={styles.sub}>{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </Fold>
    </section>
  );
}
