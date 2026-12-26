import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setDisplayChain } from "../../lib/unit";
import { CashierPanel, MoneyPanel } from "./MoneyPanel";

const LINE = "Works on the Telcoin Adiri Testnet only. Your wallet is asked to switch if it is on another network.";
const panels = [
  ["money panel", <MoneyPanel key="money" balances={null} lost={false} username={null} tables={[]} tablesLost={false} cashierTable={1} />],
  ["cashier panel", <CashierPanel key="cashier" table={1} />],
] as const;

afterEach(() => {
  cleanup();
  setDisplayChain(null);
});

describe.each(panels)("the network line of the %s", (_, panel) => {
  it("names the test network under the way to the cashier", () => {
    setDisplayChain(2017);
    render(panel);
    expect(screen.getByText(LINE)).toBeTruthy();
  });

  it.each([731, null])("says nothing about a test network on chain %s", (chainId) => {
    setDisplayChain(chainId);
    render(panel);
    expect(screen.queryByText(/Works on/)).toBeNull();
  });
});
