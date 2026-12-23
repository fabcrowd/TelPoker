// Every amount helper in both display units: chips on Adiri, TEL everywhere else.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatNet, formatWinnings } from "./format";
import { lobbyTable } from "./lobby/fixtures";
import { feltAmount, shortAmount } from "./lobby/tables";
import { parseAmount, parseAmountMessage } from "./parseTel";
import { checkRaise } from "./table/actionBar";
import { amountLabel, amountText, balanceText, exactLabel, exactText, rateText, toDecimal, unitText, walletNote, withWalletNote } from "./table/amounts";
import { countFrame } from "./table/countUp";
import { feeText } from "./table/fee";
import { resultLines } from "./table/resultLines";
import { setDisplayChain, unitName } from "./unit";

const TEL = 10n ** 18n;
const CHIP = 10n ** 11n;
const ADIRI = 2017;
const CLAIM = 5_000_000_000_000_000n;

afterEach(() => setDisplayChain(null));

describe.each([null, 731])("amounts on chain %s are TEL, as before", (chain) => {
  beforeEach(() => setDisplayChain(chain));

  it("writes and reads TEL, with no chips and no second figure", () => {
    expect(unitName()).toBe("TEL");
    expect(unitText(CLAIM)).toBe("0.005");
    expect(amountLabel(CLAIM)).toBe("0.005 TEL");
    expect(balanceText(CLAIM)).toBe("0.0050");
    expect(toDecimal(CLAIM)).toBe("0.005");
    expect(amountText(CLAIM, { units: "tel", bigBlind: 0n })).toEqual({ text: "0.005", title: "0.005 TEL" });
    expect(shortAmount(CLAIM)).toBe("0.005");
    expect(feltAmount(CLAIM.toString())).toBe("0.005");
    expect(formatNet(TEL.toString())).toBe("+1.00 TEL");
    expect(parseAmount("0.005")).toEqual({ ok: true, wei: CLAIM });
    expect(parseAmount("1,000").ok).toBe(false);
    expect(walletNote(CLAIM)).toBeNull();
    expect(withWalletNote(CLAIM)).toBe("0.005 TEL");
    expect(rateText()).toBeNull();
    expect(feeText({ handFee: "10000000000000" })).toBe("Hand fee 0.00001 TEL per hand");
  });
});

describe("amounts on Adiri are chips", () => {
  beforeEach(() => setDisplayChain(ADIRI));

  it("writes wei as chips in every helper", () => {
    expect(unitName()).toBe("chips");
    expect(unitText(CLAIM)).toBe("50,000");
    expect(unitText(CLAIM.toString())).toBe("50,000");
    expect(amountLabel(CLAIM)).toBe("50,000 chips");
    expect(amountLabel(CHIP)).toBe("1 chip");
    expect(balanceText(CLAIM)).toBe("50,000");
    expect(toDecimal(CLAIM)).toBe("50000");
    expect(amountText(CLAIM, { units: "tel", bigBlind: 0n })).toEqual({ text: "50,000", title: "50,000 chips" });
    expect(amountText(CLAIM, { units: "bb", bigBlind: CLAIM / 100n })).toEqual({ text: "100 BB", title: "50,000 chips" });
    expect(shortAmount(5_000_000_000_000n)).toBe("50");
    expect(feltAmount("100000000000000000")).toBe("1,000,000");
    expect(formatWinnings(TEL.toString())).toBe("+10,000,000");
    expect(formatWinnings((-CHIP * 5n).toString())).toBe("−5");
    expect(formatWinnings("0")).toBe("0");
    expect(formatNet(CLAIM.toString())).toBe("+50,000 chips");
    expect(feeText({ handFee: CHIP.toString() })).toBe("Hand fee 1 chip per hand");
  });

  it("keeps the truncation in ordinary text and every decimal in exact text", () => {
    const amount = 100n * CHIP + 1n;
    expect(unitText(amount)).toBe("100");
    expect(exactText(amount)).toBe("100.00000000001");
    expect(exactLabel(amount)).toBe("100.00000000001 chips");
    expect(amountText(amount, { units: "tel", bigBlind: 0n })).toEqual({ text: "100", title: "100.00000000001 chips" });
    expect(withWalletNote(amount)).toBe("100.00000000001 chips (0.000010000000000001 TEL in your wallet)");
  });

  it("states the rate and the wallet's own figure", () => {
    expect(rateText()).toBe("10,000,000 chips = 1 test TEL");
    expect(walletNote(CLAIM)).toBe("0.005 TEL in your wallet");
    expect(withWalletNote(CLAIM)).toBe("50,000 chips (0.005 TEL in your wallet)");
  });

  it("reads typed chips as exact wei", () => {
    expect(parseAmount("50,000")).toEqual({ ok: true, wei: CLAIM });
    expect(parseAmount("2000.5")).toEqual({ ok: true, wei: 2000n * CHIP + CHIP / 2n });
    expect(parseAmount("0.000000000001")).toEqual({ ok: false, reason: "too-many-decimals" });
    expect(parseAmountMessage("too-many-decimals")).toBe("A chip has at most 11 decimal places.");
  });

  it("checks a typed raise against the table's wei bounds and words the refusal in chips", () => {
    const legal = { fold: true, check: true, call: null, raiseMin: (100n * CHIP).toString(), raiseMax: (10_000n * CHIP).toString() };
    expect(checkRaise("2,500", legal, unitText)).toEqual({ ok: true, amount: 2500n * CHIP });
    expect(checkRaise("99", legal, unitText)).toEqual({ ok: false, message: "The smallest bet is 100 chips." });
    expect(checkRaise("10001", legal, unitText)).toEqual({ ok: false, message: "The largest bet is 10,000 chips." });
  });

  it("counts between two stacks in chips and ends exactly", () => {
    const mid = countFrame(100n * CHIP, 200n * CHIP, 0.5);
    expect(mid % CHIP).toBe(0n);
    expect(mid > 100n * CHIP && mid < 200n * CHIP).toBe(true);
    expect(countFrame(100n * CHIP, 200n * CHIP, 1)).toBe(200n * CHIP);
  });

  it("names the winner's amount in chips", () => {
    const result = {
      handId: "1", voided: false, board: [], rake: "0", uncalled: "0",
      seats: [{ seat: 0, username: "alice", payout: (150n * CHIP).toString(), committed: "0", hole: null }],
    };
    expect(resultLines(result as never, 0)).toEqual(["You win 150"]);
  });

  it("leaves a lobby fixture's wei alone: only the text changes", () => {
    expect(shortAmount(lobbyTable(1, 0).minBuyIn)).toBe("400,000");
  });
});
