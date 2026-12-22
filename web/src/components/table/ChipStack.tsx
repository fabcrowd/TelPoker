import { CHIP_CLASS, chipsFor } from "../../lib/table/chips";

export function ChipStack({ amount, bigBlind }: { amount: bigint; bigBlind: bigint }) {
  return (
    <span className="tp-chipstack" aria-hidden="true">
      {chipsFor(amount, bigBlind).map((d, i) => (
        <i key={i} className={`tp-chip ${CHIP_CLASS[d] ?? ""}`} />
      ))}
    </span>
  );
}
