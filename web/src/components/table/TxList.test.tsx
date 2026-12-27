import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChainContext } from "../../lib/table/chain";
import type { TxRecord } from "../../lib/table/tx";

const mocks = vi.hoisted(() => ({ handTxs: vi.fn() }));
vi.mock("../../lib/table/explorer", async (original) => ({ ...(await original<object>()), handTxs: mocks.handTxs }));

import { HandLinks, TxList } from "./TxList";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// The chain itself is not read here: handTxs is scripted.
const chain = {} as ChainContext;
const EXPLORER = "https://explorer.example";
const tx = (n: string, label: string, settles = false) => ({ hash: `0x${n.repeat(64)}` as const, label, settles });

describe("the past hands of the table", () => {
  const props = { chain, table: 1, explorerUrl: EXPLORER, liveHandId: null, liveKey: "", resultHandId: "7", active: true };

  it("links each past hand to its settle transaction, with the other transactions folded away", async () => {
    mocks.handTxs.mockResolvedValue([tx("1", "Hand opened"), tx("2", "Flop"), tx("3", "Settled", true)]);
    render(<HandLinks {...props} />);
    const link = await screen.findByRole("link", { name: "View on explorer, hand 7" });
    expect(link.textContent).toBe("View on explorer");
    expect(link.getAttribute("href")).toBe(`${EXPLORER}/tx/0x${"3".repeat(64)}`);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    const fold = screen.getByTestId("hand-txs");
    expect(fold.tagName).toBe("DETAILS");
    expect((fold as HTMLDetailsElement).open).toBe(false);
    expect(within(fold).getAllByRole("link", { hidden: true }).map((a) => a.textContent)).toEqual(["Hand opened", "Flop"]);
    expect(mocks.handTxs).toHaveBeenCalledWith(chain, 1, 7n);
  });

  it("keeps the hands it has seen, newest first", async () => {
    mocks.handTxs.mockResolvedValue([tx("3", "Settled", true)]);
    const view = render(<HandLinks {...props} />);
    await screen.findByRole("link", { name: "View on explorer, hand 7" });
    view.rerender(<HandLinks {...props} resultHandId="8" />);
    await screen.findByRole("link", { name: "View on explorer, hand 8" });
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual(["View on explorer, hand 8", "View on explorer, hand 7"]);
  });

  it("shows the running hand's transactions as they come", async () => {
    mocks.handTxs.mockResolvedValue([tx("1", "Hand opened")]);
    const view = render(<HandLinks {...props} resultHandId={null} liveHandId="9" liveKey="a" />);
    await screen.findByRole("link", { name: "Hand opened, hand 9" });
    mocks.handTxs.mockResolvedValue([tx("1", "Hand opened"), tx("2", "Flop")]);
    view.rerender(<HandLinks {...props} resultHandId={null} liveHandId="9" liveKey="b" />);
    await screen.findByRole("link", { name: "Flop, hand 9" });
  });

  it("invents no link for a hand whose settlement it cannot read", async () => {
    mocks.handTxs.mockRejectedValue(new Error("no"));
    render(<HandLinks {...props} />);
    await screen.findByText("No transaction of this hand could be read.");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("reads nothing while it is out of sight", () => {
    render(<HandLinks {...props} active={false} />);
    expect(mocks.handTxs).not.toHaveBeenCalled();
  });
});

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
