import { BaseError, CallExecutionError, ExecutionRevertedError, RawContractError } from "viem";
import { describe, expect, it } from "vitest";
import { revertReason } from "../../src/table/chain";

// NotEnoughPlayers() on HandLedger.
const NOT_ENOUGH_PLAYERS = "0xf7700743";
const CALL = { account: undefined, to: "0x0000000000000000000000000000000000000001" } as never;

const rpcError = (data: string): BaseError => Object.assign(new BaseError("rpc error"), { data });
/** What publicClient.call throws for a node that answers a revert: the revert error, wrapping the RPC error that holds the data. */
const nodeRevert = (data: string): CallExecutionError =>
  new CallExecutionError(new ExecutionRevertedError({ cause: rpcError(data), message: "execution reverted" }), CALL);
const rawRevert = (data: unknown): CallExecutionError => new CallExecutionError(new RawContractError({ data: data as never }), CALL);

describe("revertReason", () => {
  it("names the ledger error a raw call reverted with, so a refused simulation is a refusal and not a halt", () => {
    expect(revertReason(nodeRevert(NOT_ENOUGH_PLAYERS))).toBe("NotEnoughPlayers");
  });

  it("reads the return data of a raw contract error, plain or wrapped", () => {
    expect(revertReason(rawRevert(NOT_ENOUGH_PLAYERS))).toBe("NotEnoughPlayers");
    expect(revertReason(rawRevert({ data: NOT_ENOUGH_PLAYERS }))).toBe("NotEnoughPlayers");
  });

  it("keeps the selector of an error the ledger's ABI does not know", () => {
    expect(revertReason(nodeRevert("0xdeadbeef"))).toBe("reverted (0xdeadbeef)");
  });

  it("is a plain revert when the node sends no data", () => {
    expect(revertReason(new CallExecutionError(new ExecutionRevertedError({ message: "execution reverted" }), CALL))).toBe("reverted");
  });

  it("is null for an error that is not a revert", () => {
    expect(revertReason(new Error("socket closed"))).toBeNull();
    expect(revertReason(new CallExecutionError(new BaseError("timeout"), CALL))).toBeNull();
  });
});
