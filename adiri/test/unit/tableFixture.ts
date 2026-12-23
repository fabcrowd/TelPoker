import { pickButtonPos } from "@telcoinpoker/shared";
import { encodeAbiParameters, keccak256, toHex, type Address, type Hex } from "viem";
import type { AuditInput, BalanceSnapshot, ChainLog, ChainTx } from "../../src/table/auditTypes.js";
import { scriptHand, type HandScript, type StrategyName } from "../../src/table/handScript.js";

// A hand-built chain: events and transactions written by a tiny model of the table contract, driven by the shared engine.
// It is a fixture for the audit's pure function; nothing here talks to a node.

const addr = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}`;
const word = (label: string): Hex => keccak256(toHex(label));

export const FIXTURE = {
  config: { smallBlind: 5n, bigBlind: 10n, rakeBps: 500, rakeCap: 20n, maxSeats: 6, maxBuyIn: 1_000n, handFee: 2n, actTimeout: 30, seedTimeout: 40, settleTimeout: 45 },
  ledger: addr(0x1001), vault: addr(0x1002), treasury: addr(0x1003), relayer: addr(0x1004), operator: addr(0x1005),
  players: [addr(0x2001), addr(0x2002), addr(0x2003)] as Address[],
  sessions: [addr(0x3001), addr(0x3002), addr(0x3003)] as Address[],
  funding: 5_000n, deposit: 3_000n, initialBuyIns: [200n, 300n, 400n], rebuy: 250n,
  gasUsed: 100_000n, gasLimit: 500_000n, gasPrice: 7n, firstBlock: 1_000n, firstTimestamp: 1_800_000_000n, blockSeconds: 2n,
};

export const DEFAULT_MIX: readonly StrategyName[] = ["sidepot", "foldPreflop", "showdown", "timeoutFold", "leave", "random", "random"];

export interface FixtureOptions {
  mix?: readonly StrategyName[];
  /** Hand index (0-based) whose settle becomes a HandVoided for reason 2, as a bad board card would cause. */
  voidHandIndex?: number;
  /** The reason of that HandVoided (default 2). Reasons 1 and 4 come from `voidHand` or `forceExit` after settleTimeout. */
  voidReason?: number;
  /** The voided hand ends in the seed round, after seedTimeout and before HandStarted: reason 1 by the relayer, reason 4 by the last dealt-in seat, which asked to leave. */
  voidInSeedRound?: boolean;
  /** Hand index (0-based) whose fee is debited twice from the first dealt-in seat and not at all from the second: the totals stay right. */
  wrongFeeSeatIndex?: number;
}

export interface Fixture {
  input: AuditInput;
}

class Builder {
  logs: ChainLog[] = [];
  txs: ChainTx[] = [];
  private nonces = new Map<string, number>();
  private block = FIXTURE.firstBlock;
  private clock = FIXTURE.firstTimestamp;

  /** `wait` seconds pass before the transaction's block (a real wait for a contract timeout). */
  tx(from: Address, fn: string, value = 0n, to: Address | null = FIXTURE.ledger, wait = 0): Hex {
    const nonce = this.nonces.get(from) ?? 0;
    this.nonces.set(from, nonce + 1);
    this.block += 1n;
    this.clock += FIXTURE.blockSeconds + BigInt(wait);
    const hash = word(`tx ${this.txs.length}`);
    this.txs.push({ hash, from, to, nonce, value, blockNumber: this.block, timestamp: this.clock, transactionIndex: 0, status: "success", gasUsed: FIXTURE.gasUsed, gasLimit: FIXTURE.gasLimit, effectiveGasPrice: FIXTURE.gasPrice, fn });
    return hash;
  }

  emit(hash: Hex, name: string, args: Record<string, unknown>): void {
    const logIndex = this.logs.filter((l) => l.txHash === hash).length;
    this.logs.push({ name, blockNumber: this.block, logIndex, transactionIndex: 0, txHash: hash, timestamp: this.clock, args });
  }

  fees(player: Address): bigint {
    return this.txs.filter((t) => t.from === player).reduce((a, t) => a + t.gasUsed * t.effectiveGasPrice, 0n);
  }
}

const sum = (v: readonly bigint[]): bigint => v.reduce((a, b) => a + b, 0n);

/** Plays the mix through the model and returns a clean AuditInput (the audit finds no problem in it). */
export function buildFixture(options: FixtureOptions = {}): Fixture {
  const mix = options.mix ?? DEFAULT_MIX;
  const b = new Builder();
  let lcg = 12345;
  const rng = (): number => {
    lcg = (Math.imul(lcg, 1103515245) + 12345) >>> 0;
    return (lcg >>> 8) / 16777216;
  };
  const stacks: bigint[] = [0n, 0n, 0n, 0n, 0n, 0n];
  const lobby: bigint[] = [0n, 0n, 0n];
  const snapshots: BalanceSnapshot[] = [];
  let unswept = 0n;
  let swept = 0n;
  let unclaimed = 0n;
  const fee = FIXTURE.config.handFee;
  const claim = (): void => {
    const hash = b.tx(FIXTURE.relayer, "claimHandFees");
    b.emit(hash, "HandFeesClaimed", { table: 1, relayer: FIXTURE.relayer, amount: unclaimed });
    unclaimed = 0n;
  };
  let prevButton: number | null = null;
  const handsPlayed: bigint[] = [];

  FIXTURE.players.forEach((p) => b.tx(FIXTURE.operator, "transfer", FIXTURE.funding, p));
  const withdrawn = [0n, 0n, 0n];
  const snapshot = (label: string): void => {
    snapshots.push({
      label, block: 5_000n + BigInt(snapshots.length), ledgerBalance: sum(stacks) + unswept + unclaimed, vaultBalance: sum(lobby),
      treasuryBalance: swept, unswept, unclaimedFees: unclaimed, committed: 0n, seatStacks: [...stacks], lobby: [...lobby],
    });
  };
  const sitDown = (i: number, amount: bigint): void => {
    const hash = b.tx(FIXTURE.relayer, "buyIn");
    b.emit(hash, "BoughtIn", { table: 1, seat: i, owner: FIXTURE.players[i], amount });
    lobby[i] = (lobby[i] as bigint) - amount;
    stacks[i] = amount;
  };
  FIXTURE.players.forEach((p, i) => {
    const hash = b.tx(p, "depositAndAuthorize", FIXTURE.deposit, FIXTURE.vault);
    b.emit(hash, "Deposited", { owner: p, amount: FIXTURE.deposit });
    lobby[i] = FIXTURE.deposit;
  });
  FIXTURE.initialBuyIns.forEach((amount, i) => sitDown(i, amount));
  snapshot("after buy-ins");

  mix.forEach((strategy, index) => {
    FIXTURE.players.forEach((_, i) => {
      if ((stacks[i] as bigint) === 0n && (lobby[i] as bigint) >= FIXTURE.rebuy) sitDown(i, FIXTURE.rebuy);
    });
    const seats = stacks.flatMap((stack, seat) => (stack > fee && seat < 3 ?[{ seat, stack }] : []));
    const handId = BigInt(index + 1);
    let script: HandScript | undefined;
    let serverSeed: Hex = "0x";
    let playerSeeds: Hex[] = [];
    for (let attempt = 0; attempt < 2_000 && script === undefined; attempt++) {
      const s = word(`server ${handId} ${attempt}`);
      const ps = seats.map((_, i) => word(`player ${handId} ${attempt} ${i}`));
      const candidate = scriptHand({ config: FIXTURE.config, handId, seats, prevButtonSeat: prevButton, serverSeed: s, playerSeeds: ps, strategy, rng });
      if (strategy !== "sidepot" || (candidate.pots.layers >= 2 && candidate.pots.differsFromSinglePot)) {
        script = candidate;
        serverSeed = s;
        playerSeeds = ps;
      }
    }
    if (script === undefined) throw new Error(`the fixture found no seeds for ${strategy}`);
    const buttonSeat = (seats[pickButtonPos(seats.map((s) => s.seat), prevButton)] as { seat: number }).seat;
    prevButton = buttonSeat;
    const open = b.tx(FIXTURE.relayer, "openHand");
    b.emit(open, "HandOpened", {
      table: 1, handId, seedHash: keccak256(serverSeed), buttonSeat, seats: seats.map((s) => s.seat),
      owners: seats.map((s) => FIXTURE.players[s.seat]), keys: seats.map((s) => FIXTURE.sessions[s.seat]), stacks: seats.map((s) => s.stack),
    });
    if (options.voidInSeedRound === true && options.voidHandIndex === index) {
      const reason = options.voidReason ?? 1;
      const last = seats[seats.length - 1] as { seat: number; stack: bigint };
      const owner = FIXTURE.players[last.seat] as Address;
      if (reason === 4) b.emit(b.tx(FIXTURE.relayer, "requestLeave"), "LeaveRequested", { table: 1, seat: last.seat, owner, immediate: false });
      const hash = b.tx(reason === 4 ? owner : FIXTURE.relayer, reason === 4 ? "forceExit" : "voidHand", 0n, FIXTURE.ledger, FIXTURE.config.seedTimeout);
      b.emit(hash, "HandVoided", { handId, reason, refunds: seats.map(() => 0n) });
      if (reason === 4) {
        b.emit(hash, "SeatPaid", { table: 1, seat: last.seat, owner, amount: last.stack });
        lobby[last.seat] = (lobby[last.seat] as bigint) + last.stack;
        stacks[last.seat] = 0n;
      }
      handsPlayed.push(handId);
      snapshot(`after hand ${handId}`);
      return;
    }
    const committed = new Map<number, bigint>(seats.map((s) => [s.seat, 0n]));
    const leaving = new Set<number>();
    for (const step of script.steps) {
      if (step.t === "start") {
        const hash = b.tx(FIXTURE.relayer, "startHand");
        b.emit(hash, "HandStarted", { handId, playerSeeds });
        const debits = options.wrongFeeSeatIndex === index ? seats.map((_, i) => (i === 0 ? 2n * fee : i === 1 ? 0n : fee)) : seats.map(() => fee);
        seats.forEach((s, i) => (stacks[s.seat] = (stacks[s.seat] as bigint) - (debits[i] as bigint)));
        b.emit(hash, "HandFeeCharged", { handId, feePerSeat: fee, seats: seats.length });
      } else if (step.t === "blind") {
        b.emit(b.tx(FIXTURE.relayer, "postBlind"), "BlindPosted", { handId, seat: step.seat, kind: step.kind === "small" ? 0 : 1, amount: step.amount });
        committed.set(step.seat, (committed.get(step.seat) as bigint) + step.amount);
        stacks[step.seat] = (stacks[step.seat] as bigint) - step.amount;
      } else if (step.t === "commit") b.emit(b.tx(FIXTURE.relayer, "dealStreet"), "StreetDealt", { handId, street: 0, data: encodeAbiParameters([{ type: "bytes32[]" }], [step.commitments]) });
      else if (step.t === "deal") b.emit(b.tx(FIXTURE.relayer, "dealStreet"), "StreetDealt", { handId, street: step.street, data: toHex(Uint8Array.from(step.cards)) });
      else if (step.t === "leave") {
        leaving.add(step.seat);
        b.emit(b.tx(FIXTURE.relayer, "requestLeave"), "LeaveRequested", { table: 1, seat: step.seat, owner: FIXTURE.players[step.seat], immediate: false });
      } else if (step.t === "act" || step.t === "timeout") {
        const timedOut = step.t === "timeout";
        const wait = timedOut && !leaving.has(step.seat) ? FIXTURE.config.actTimeout : 0;
        const hash = b.tx(FIXTURE.relayer, timedOut ? "timeout" : "act", 0n, FIXTURE.ledger, wait);
        b.emit(hash, "Acted", { handId, seq: step.seq, seat: step.seat, action: timedOut ? (step.folds ? 0 : 1) : step.action, amount: timedOut ? 0n : step.amount, moved: step.moved, timedOut });
        committed.set(step.seat, (committed.get(step.seat) as bigint) + step.moved);
        stacks[step.seat] = (stacks[step.seat] as bigint) - step.moved;
      } else {
        const voided = options.voidHandIndex === index;
        const reason = options.voidReason ?? 2;
        const waited = voided && reason !== 2;
        const hash = b.tx(FIXTURE.relayer, waited ? (reason === 4 ? "forceExit" : "voidHand") : "settle", 0n, FIXTURE.ledger, waited ? FIXTURE.config.settleTimeout : 0);
        if (voided) {
          b.emit(hash, "HandVoided", { handId, reason, refunds: seats.map((s) => committed.get(s.seat) as bigint) });
          b.emit(hash, "HandFeeRefunded", { handId, feePerSeat: fee, seats: seats.length });
          seats.forEach((s) => (stacks[s.seat] = (stacks[s.seat] as bigint) + (committed.get(s.seat) as bigint) + fee));
        } else {
          b.emit(hash, "HandSettled", { handId, serverSeed, rake: step.rake, uncalled: step.uncalled, payouts: step.payouts });
          seats.forEach((s, i) => (stacks[s.seat] = (stacks[s.seat] as bigint) + (step.payouts[i] as bigint)));
          unswept += step.rake;
          unclaimed += fee * BigInt(seats.length);
        }
        seats.forEach((s) => {
          const stack = stacks[s.seat] as bigint;
          if (!leaving.has(s.seat) && stack > 0n) return;
          b.emit(hash, "SeatPaid", { table: 1, seat: s.seat, owner: FIXTURE.players[s.seat], amount: stack });
          lobby[s.seat] = (lobby[s.seat] as bigint) + stack;
          stacks[s.seat] = 0n;
        });
      }
    }
    handsPlayed.push(handId);
    if (index === 3) claim();
    snapshot(`after hand ${handId}`);
  });

  FIXTURE.players.forEach((p, i) => {
    if ((stacks[i] as bigint) > 0n) {
      const hash = b.tx(FIXTURE.relayer, "requestLeave");
      b.emit(hash, "LeaveRequested", { table: 1, seat: i, owner: p, immediate: true });
      b.emit(hash, "SeatPaid", { table: 1, seat: i, owner: p, amount: stacks[i] });
      lobby[i] = (lobby[i] as bigint) + (stacks[i] as bigint);
      stacks[i] = 0n;
    }
  });
  FIXTURE.players.forEach((p, i) => {
    const hash = b.tx(p, "withdraw", 0n, FIXTURE.vault);
    b.emit(hash, "Withdrawn", { owner: p, amount: lobby[i] });
    withdrawn[i] = lobby[i] as bigint;
    lobby[i] = 0n;
  });
  const sweep = b.tx(FIXTURE.relayer, "sweepRake");
  b.emit(sweep, "RakeSwept", { table: 1, treasury: FIXTURE.treasury, amount: unswept });
  swept += unswept;
  unswept = 0n;
  claim();
  snapshot("final");

  const counts: Record<string, number> = {};
  b.txs.forEach((t) => (counts[t.fn] = (counts[t.fn] ?? 0) + 1));
  const input: AuditInput = {
    chainId: 1, expectedChainId: 1, table: 1, config: FIXTURE.config,
    addresses: { ledger: FIXTURE.ledger, vault: FIXTURE.vault, treasury: FIXTURE.treasury, relayer: FIXTURE.relayer, operator: FIXTURE.operator, players: FIXTURE.players },
    logs: b.logs, txs: b.txs, snapshots,
    balances: {
      walletBefore: [0n, 0n, 0n],
      walletAfter: FIXTURE.players.map((p, i) => FIXTURE.funding - FIXTURE.deposit + (withdrawn[i] as bigint) - b.fees(p)),
      lobbyAfter: [0n, 0n, 0n], stackAfter: [0n, 0n, 0n], treasuryBefore: 0n, treasuryAfter: swept,
    },
    expected: { hands: handsPlayed.length, txCounts: counts, voidedHands: [], handFee: FIXTURE.config.handFee },
  };
  return { input };
}
