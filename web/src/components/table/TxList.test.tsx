import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { TxRecord } from "../../lib/table/tx";
import { TxList } from "./TxList";

afterEach(cleanup);

function row(over: Partial<TxRecord>) {
  render(<TxList txs={[{ id: 1, label: "Withdraw", hash: `0x${"ab".repeat(32)}`, status: "sent", message: null, ...over }]} explorerUrl={null} />);
  return { row: screen.getByTestId("tx-row"), status: screen.getByTestId("tx-status") };
}

describe("a wallet transaction row", () => {
  it("shows a pending message in a neutral colour, never the error colour", () => {
    const r = row({ message: "Still pending on the chain." });
    expect(r.row.dataset.status).toBe("sent");
    expect(r.status.className).toBe("c-2");
    expect(screen.getByText("Still pending on the chain.").className).toBe("c-2");
  });

  it("is green once included and coral when failed", () => {
    expect(row({ status: "included" }).status.className).toBe("c-mint");
    cleanup();
    expect(row({ status: "failed", message: "The chain rejected this transaction." }).status.className).toBe("c-coral");
    expect(screen.getByText("The chain rejected this transaction.").className).toBe("c-coral");
  });
});
