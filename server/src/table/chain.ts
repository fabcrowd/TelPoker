// The real ChainAdapter: reads through a viem public client, writes through the relayer.
import { canChangeBlinds, complianceRegistryAbi, handLedgerAbi, playerVaultAbi } from "@telcoinpoker/shared";
import {
  BaseError,
  ContractFunctionRevertedError,
  decodeErrorResult,
  decodeEventLog,
  encodeFunctionData,
  ExecutionRevertedError,
  RawContractError,
  type Address,
  type Hex,
} from "viem";
import { TimeGatedRevertError, type CallKind, type Relayer, type TxReceipt } from "./relayer";
import {
  CallRevertedError,
  CLAIM_KEY_MARGIN_SECONDS,
  HaltedError,
  TOO_EARLY_RETRY_MS,
  TooEarlyError,
  type ActCall,
  type ActedEvent,
  type ActResult,
  type BlindEvent,
  type BuyInCall,
  type ChainAdapter,
  type ChainSeat,
  type HandSnapshot,
  type HandStart,
  type HandStarted,
  type HandStatus,
  type Included,
  type LeaveCall,
  type OnChainTableConfig,
  type PlayerCall,
  type SettledEvent,
  type TableChainState,
  type VoidedEvent,
} from "./types";
import type { PhaseValue } from "@telcoinpoker/shared";
import { ClockSkew, SupersededError } from "./timeGate";
import type { ReadClient } from "./viemTransport";

const NO_ACTOR = 255;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

type LedgerLog = ReturnType<typeof decodeEventLog<typeof handLedgerAbi>>;

export interface ChainAdapterDeps {
  publicClient: ReadClient;
  relayer: Relayer;
  relayerAddress: Address;
  handLedger: Address;
  playerVault: Address;
  chainId: number;
  /** Told once when the server's clock is more than the cap ahead of the chain's, and about every openHand that reverted. */
  warn?: (message: string) => void;
  /** Wait before the replay of a reverted time-gated call is tried again after an RPC error. */
  replayRetryMs?: number;
}

/** Tries after the first one when the replay of a reverted time-gated call fails on an RPC error. */
const REPLAY_MAX_RETRIES = 5;
/** A lost race reverts an openHand once. This many in a row at one table is a lasting cause, and each one costs gas: halt. */
const OPEN_HAND_MAX_REVERTS = 3;

/** The reason of a reverted call: the decoded ledger error, or its selector when the ABI does not know it. Null when the error is not a revert. */
export function revertReason(error: unknown): string | null {
  if (!(error instanceof BaseError)) return null;
  const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
  if (reverted instanceof ContractFunctionRevertedError) return reverted.data?.errorName ?? reverted.shortMessage;
  // A raw `call` (calldata, no ABI) reports a revert as an ExecutionRevertedError or a RawContractError; the return data
  // sits on the RPC error underneath.
  const raw = error.walk((e) => e instanceof RawContractError || e instanceof ExecutionRevertedError);
  if (raw === null || raw === undefined) return null;
  let data: string | undefined;
  error.walk((e) => {
    const value = (e as { data?: unknown }).data;
    const hex = typeof value === "string" ? value : (value as { data?: unknown } | undefined)?.data;
    if (typeof hex === "string" && /^0x[0-9a-fA-F]*$/.test(hex)) data = hex;
    return data !== undefined;
  });
  if (data === undefined || data === "0x") return "reverted";
  try {
    return decodeErrorResult({ abi: handLedgerAbi, data: data as Hex }).errorName;
  } catch {
    return `reverted (${data.slice(0, 10)})`;
  }
}

/** The most blocks one log read spans. */
const LOG_BLOCKS = 2_000n;
/** How far a block's time may lag the server's clock when looking back for a hand. */
const CLOCK_ROOM_MS = 10 * 60_000;

export function createChainAdapter(deps: ChainAdapterDeps): ChainAdapter {
  const { publicClient, relayer, relayerAddress, handLedger, playerVault, chainId } = deps;
  const openedAt = new Map<bigint, bigint>();
  /** Per table: openHands that reverted since its last one that did not. */
  const openReverts = new Map<number, number>();

  const read = <F extends "tableConfig" | "seatOf" | "openHandOf" | "unsweptRake" | "unclaimedHandFees" | "blindLevelOf" | "handView" | "handMeta">(
    functionName: F,
    args: readonly unknown[],
  ) =>
    publicClient.readContract({ address: handLedger, abi: handLedgerAbi, functionName, args } as never) as Promise<unknown>;

  let changeable: boolean | null = null;
  /** Null for a ledger deployed before the blinds could change. */
  const readBlindLevel = async (table: number): Promise<number | null> => {
    changeable ??= canChangeBlinds(await publicClient.getCode({ address: handLedger }));
    return changeable ? Number(await read("blindLevelOf", [table])) : null;
  };

  const skew = new ClockSkew(deps.warn);
  /** Best effort: a block that could not be read only means no sample, and timeouts then rely on the fixed margin alone. */
  const sampleSkew = (receipt: TxReceipt): void => {
    if (receipt.blockTimestamp !== null) skew.observe(receipt.blockTimestamp, receipt.seenAtMs);
  };

  const send = async (kind: CallKind, data: Hex, handId: bigint | null = null): Promise<TxReceipt> => {
    const receipt = await relayer.submit(kind, handLedger, data, handId);
    sampleSkew(receipt);
    return receipt;
  };

  /** Several of the relayer's own calls back to back; resolves when every one is included. */
  const sendBurst = async (calls: readonly { kind: CallKind; data: Hex }[], handId: bigint | null): Promise<TxReceipt[]> => {
    const receipts = await relayer.submitBurst(calls.map((call) => ({ ...call, to: handLedger, handId })));
    receipts.forEach(sampleSkew);
    return receipts;
  };

  const logsOf = (receipt: TxReceipt): LedgerLog[] => {
    const out: LedgerLog[] = [];
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== handLedger.toLowerCase()) continue;
      try {
        out.push(decodeEventLog({ abi: handLedgerAbi, data: log.data, topics: log.topics as [Hex, ...Hex[]] }));
      } catch {
        // An event of another ABI in the same transaction.
      }
    }
    return out;
  };

  const included = (r: TxReceipt): Included => ({ blockNumber: r.blockNumber, txHash: r.transactionHash, blockTime: r.blockTimestamp });

  const blindOf = (receipt: TxReceipt, handId: bigint): BlindEvent => {
    for (const log of logsOf(receipt)) {
      if (log.eventName === "BlindPosted" && log.args.handId === handId) {
        return { seat: log.args.seat, kind: log.args.kind, amount: log.args.amount };
      }
    }
    return missing("BlindPosted");
  };

  const toActed = (args: { seq: number; seat: number; action: number; amount: bigint; moved: bigint; timedOut: boolean }): ActedEvent => ({
    seq: args.seq,
    seat: args.seat,
    action: args.action,
    amount: args.amount,
    moved: args.moved,
    timedOut: args.timedOut,
  });

  const actedOf = (receipt: TxReceipt, handId: bigint, seq?: number): ActedEvent | undefined => {
    for (const log of logsOf(receipt)) {
      if (log.eventName === "Acted" && log.args.handId === handId && (seq === undefined || log.args.seq === seq)) {
        return toActed(log.args);
      }
    }
    return undefined;
  };

  const missing = (what: string): never => {
    relayer.halt(`${what} event missing from the receipt`);
    throw new Error(`${what} event missing from the receipt`);
  };
  const need = <T>(value: T | undefined, what: string): T => (value === undefined ? missing(what) : value);

  const callData = (call: PlayerCall): Hex => {
    switch (call.kind) {
      case "buyIn":
        return encodeFunctionData({
          abi: handLedgerAbi,
          functionName: "buyIn",
          args: [call.player, call.table, call.seat, call.amount, call.nonce, call.deadline, call.signature],
        });
      case "leave":
        return encodeFunctionData({
          abi: handLedgerAbi,
          functionName: "requestLeave",
          args: [call.player, call.table, call.nonce, call.deadline, call.signature],
        });
      case "act":
        return actData(call);
    }
  };

  const removeSeatData = (table: number, seat: number): Hex =>
    encodeFunctionData({ abi: handLedgerAbi, functionName: "removeSeat", args: [table, seat] });

  const actData = (call: ActCall): Hex =>
    encodeFunctionData({
      abi: handLedgerAbi,
      functionName: "act",
      args: [call.handId, call.seq, call.action, call.amount, call.deadline, call.signature],
    });

  const simulateData = async (data: Hex, blockNumber?: bigint, client = publicClient): Promise<string | null> => {
    try {
      await client.call({ account: relayerAddress, to: handLedger, data, ...(blockNumber === undefined ? {} : { blockNumber }) });
      return null;
    } catch (error) {
      const reason = revertReason(error);
      if (reason !== null) return reason;
      throw error;
    }
  };

  /** Why the call reverted in that block. An RPC error answers nothing, so it is asked again a bounded number of times; then null. */
  const replayReason = async (data: Hex, blockNumber: bigint): Promise<string | null> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await simulateData(data, blockNumber);
      } catch {
        if (attempt >= REPLAY_MAX_RETRIES) return null;
        await new Promise<void>((resolve) => setTimeout(resolve, deps.replayRetryMs ?? TOO_EARLY_RETRY_MS));
      }
    }
  };

  /**
   * Sends a time-gated call (timeout, voidHand) without simulating it first: an eth_call at the latest block sees a
   * stale timestamp (Adiri makes no block while nothing waits), so its answer proves nothing about the real transaction.
   * A reverted receipt is classified by replaying the call at the block it reverted in: too early is retriable
   * (TooEarlyError), a timeout of a hand that left Betting is superseded, anything else halts like any failed call. The contract's voidHand answers NotVoidable until its
   * deadline, so for that call NotVoidable counts as too early; a bounded retry then turns a permanent one into a halt.
   */
  const sendTimeGated = async (kind: "timeout" | "voidHand", data: Hex, handId: bigint): Promise<TxReceipt> => {
    try {
      return await send(kind, data, handId);
    } catch (error) {
      if (!(error instanceof TimeGatedRevertError)) throw error;
      const reason = await replayReason(data, error.blockNumber);
      if (reason === (kind === "timeout" ? "TooEarly" : "NotVoidable")) throw new TooEarlyError(kind);
      // Anyone may call timeout: someone else's was mined first and the hand left Betting. The caller re-reads the hand.
      if (kind === "timeout" && reason === "BadPhase") throw new SupersededError();
      relayer.halt(error.message);
      throw new HaltedError(error.message);
    }
  };

  return {
    chainId,
    handLedger,

    blockNumber: () => publicClient.getBlockNumber(),

    clockSkewMs: () => skew.ms(Date.now()),

    clockOffsetMs: () => skew.offsetMs(Date.now()),

    async seatOf(table: number, seat: number): Promise<ChainSeat> {
      const [owner, stack, leaving] = (await read("seatOf", [table, seat])) as readonly [Address, bigint, boolean];
      return { seat, owner, stack, leaving };
    },

    async loadTable(table: number): Promise<TableChainState> {
      const raw = (await read("tableConfig", [table])) as OnChainTableConfig;
      const config: OnChainTableConfig = {
        smallBlind: raw.smallBlind,
        bigBlind: raw.bigBlind,
        minBuyIn: raw.minBuyIn,
        maxBuyIn: raw.maxBuyIn,
        maxSeats: raw.maxSeats,
        rakeBps: raw.rakeBps,
        rakeCap: raw.rakeCap,
        actTimeout: raw.actTimeout,
        seedTimeout: raw.seedTimeout,
        settleTimeout: raw.settleTimeout,
        relayer: raw.relayer,
        handFee: raw.handFee,
      };
      if (config.maxSeats === 0) throw new Error(`table ${table} does not exist`);
      if (config.relayer.toLowerCase() !== relayerAddress.toLowerCase()) {
        throw new Error(`table ${table} is run by another relayer key`);
      }
      const seats = await Promise.all(
        Array.from({ length: config.maxSeats }, async (_, seat) => {
          const [owner, stack, leaving] = (await read("seatOf", [table, seat])) as readonly [Address, bigint, boolean];
          return { seat, owner, stack, leaving };
        }),
      );
      const [openHandId, unsweptRake, unclaimedFees, blindLevel] = await Promise.all([
        read("openHandOf", [table]),
        read("unsweptRake", [table]),
        read("unclaimedHandFees", [table]),
        readBlindLevel(table),
      ]);
      return {
        config,
        seats: seats.filter((s) => s.owner !== ZERO_ADDRESS),
        openHandId: openHandId as bigint,
        unsweptRake: unsweptRake as bigint,
        unclaimedFees: unclaimedFees as bigint,
        blindLevel,
      };
    },

    async handStatus(handId: bigint): Promise<HandStatus> {
      const [view, meta] = await Promise.all([read("handView", [handId]), read("handMeta", [handId])]);
      const v = view as readonly [number, number, number, ...unknown[]];
      const m = meta as readonly [Hex, bigint, number, number, number, bigint, bigint, readonly number[], ...unknown[]];
      const toAct = v[2];
      return {
        phase: v[0] as PhaseValue,
        lastProgress: Number(m[1]),
        actorSeat: toAct === NO_ACTOR ? null : (m[7][toAct] ?? null),
      };
    },

    async readActed(handId: bigint, fromSeq: number): Promise<ActedEvent[]> {
      const logs = await publicClient.getContractEvents({
        address: handLedger,
        abi: handLedgerAbi,
        eventName: "Acted",
        args: { handId },
        fromBlock: openedAt.get(handId) ?? 0n,
        toBlock: "latest",
      });
      return logs
        .map((l) => toActed(l.args as Parameters<typeof toActed>[0]))
        .filter((e) => e.seq >= fromSeq)
        .sort((a, b) => a.seq - b.seq);
    },

    // No single read gives the stacks a hand left: the contract keeps only the seats as they are now. They are what the
    // hand opened with, less its fee, blinds and bets, plus its payouts, each from the event that says it.
    async settledSince(table: number, after: bigint, sinceMs: number) {
      // Backwards in pieces, since a node caps the blocks of one log read.
      const head = await publicClient.getBlockNumber({ cacheTime: 0 });
      const opened = [];
      for (let to = head; ; to -= LOG_BLOCKS) {
        const from = to >= LOG_BLOCKS ? to - LOG_BLOCKS + 1n : 0n;
        const logs = await publicClient.getContractEvents({ address: handLedger, abi: handLedgerAbi, eventName: "HandOpened", args: { table }, fromBlock: from, toBlock: to });
        opened.push(...logs.filter((l) => (l.args.handId as bigint) > after));
        if (from === 0n || logs.some((l) => (l.args.handId as bigint) <= after)) break;
        const oldest = await publicClient.getBlock({ blockNumber: from });
        if (Number(oldest.timestamp) * 1000 < sinceMs - CLOCK_ROOM_MS) break;
      }
      opened.sort((a, b) => ((a.args.handId as bigint) < (b.args.handId as bigint) ? -1 : 1));
      const settled = [];
      for (const log of opened) {
        const { handId, owners, seats, stacks } = log.args as { handId: bigint; owners: readonly Address[]; seats: readonly number[]; stacks: readonly bigint[] };
        // Forward in pieces until the hand's end: a long hand runs past one of them.
        const done = [];
        const voided = [];
        const fees = [];
        const blinds: { args: { seat?: number; amount?: bigint } }[] = [];
        const acted: { args: { seat?: number; moved?: bigint } }[] = [];
        for (let from = log.blockNumber; from <= head && done.length === 0 && voided.length === 0; from += LOG_BLOCKS) {
          const last = from + LOG_BLOCKS - 1n;
          const range = { address: handLedger, abi: handLedgerAbi, args: { handId }, fromBlock: from, toBlock: last < head ? last : head };
          const piece = await Promise.all([
            publicClient.getContractEvents({ ...range, eventName: "HandSettled" }),
            publicClient.getContractEvents({ ...range, eventName: "HandVoided" }),
            publicClient.getContractEvents({ ...range, eventName: "HandFeeCharged" }),
            publicClient.getContractEvents({ ...range, eventName: "BlindPosted" }),
            publicClient.getContractEvents({ ...range, eventName: "Acted" }),
          ]);
          done.push(...piece[0]);
          voided.push(...piece[1]);
          fees.push(...piece[2]);
          blinds.push(...piece[3]);
          acted.push(...piece[4]);
        }
        if (voided.length > 0) continue;
        const payouts = done[0]?.args.payouts;
        if (payouts === undefined) {
          // A node that lags looks like this too, so it is never taken for a voided hand.
          if (((await read("openHandOf", [table])) as bigint) === handId) continue;
          throw new Error(`hand ${handId} has neither a settlement nor a void on the chain yet`);
        }
        const fee = fees[0]?.args.feePerSeat ?? 0n;
        const put = (seat: number): bigint =>
          blinds.reduce((sum, b) => (b.args.seat === seat ? sum + (b.args.amount as bigint) : sum), 0n) +
          acted.reduce((sum, a) => (a.args.seat === seat ? sum + (a.args.moved as bigint) : sum), 0n);
        const rows = owners.map((owner, i) => ({
          owner,
          stack: stacks[i] as bigint,
          stackAfter: (stacks[i] as bigint) - fee - put(seats[i] as number) + (payouts[i] as bigint),
        }));
        settled.push({ handId, rows });
      }
      return settled;
    },

    // A player's request waits for this one, so it does not get the table loop's long retries.
    simulate: (call: PlayerCall) => simulateData(callData(call), undefined, publicClient.forPlayers),

    async openHand(table: number, handId: bigint, seedHash: Hex): Promise<HandSnapshot | null> {
      const data = encodeFunctionData({ abi: handLedgerAbi, functionName: "openHand", args: [table, handId, seedHash] });
      if ((await simulateData(data)) !== null) return null;
      // A player's own leave or key change can land between the simulation and the block: a revert opens no hand either.
      let receipt: TxReceipt;
      try {
        receipt = await send("openHand", data, handId);
      } catch (error) {
        if (!(error instanceof CallRevertedError)) throw error;
        const count = (openReverts.get(table) ?? 0) + 1;
        openReverts.set(table, count);
        // Thrown out of the hand, this halts the table and the relayer.
        if (count >= OPEN_HAND_MAX_REVERTS) throw new Error(`openHand reverted ${count} times in a row at table ${table}`);
        deps.warn?.(`openHand reverted at table ${table}, ${count} in a row: no hand was opened`);
        return null;
      }
      openReverts.delete(table);
      for (const log of logsOf(receipt)) {
        if (log.eventName === "HandOpened" && log.args.handId === handId) {
          openedAt.set(handId, receipt.blockNumber);
          return {
            handId,
            buttonSeat: log.args.buttonSeat,
            seats: [...log.args.seats],
            owners: [...log.args.owners],
            keys: [...log.args.keys],
            stacks: [...log.args.stacks],
            blockNumber: receipt.blockNumber,
            blockTime: receipt.blockTimestamp,
          };
        }
      }
      return missing("HandOpened");
    },

    // None of the four can be simulated: each needs the state the one before it leaves. Their arguments are checked
    // already (the seed signatures by the server, the blind seats by the engine, the commitments made by the dealer).
    async startAndDeal({ handId, playerSeeds, seedSigs, smallBlindSeat, bigBlindSeat, commitments }: HandStart): Promise<HandStarted> {
      const blind = (seat: number) => ({ kind: "postBlind" as const, data: encodeFunctionData({ abi: handLedgerAbi, functionName: "postBlind", args: [handId, seat] }) });
      const [, small, big, deal] = (await sendBurst(
        [
          { kind: "startHand", data: encodeFunctionData({ abi: handLedgerAbi, functionName: "startHand", args: [handId, playerSeeds, seedSigs] }) },
          blind(smallBlindSeat),
          blind(bigBlindSeat),
          { kind: "dealStreet", data: encodeFunctionData({ abi: handLedgerAbi, functionName: "dealStreet", args: [handId, 0, commitments] }) },
        ],
        handId,
      )) as [TxReceipt, TxReceipt, TxReceipt, TxReceipt];
      return { small: blindOf(small, handId), big: blindOf(big, handId), blockTime: deal.blockTimestamp };
    },

    async dealStreets(handId, streets) {
      const calls = streets.map(({ street, data }) => ({
        kind: "dealStreet" as const,
        data: encodeFunctionData({ abi: handLedgerAbi, functionName: "dealStreet", args: [handId, street, data] }),
      }));
      return included((await sendBurst(calls, handId)).at(-1) as TxReceipt);
    },

    async act(call: ActCall): Promise<ActResult> {
      const receipt = await send("act", actData(call), call.handId);
      const event = actedOf(receipt, call.handId, call.seq);
      return event === undefined ? { applied: false } : { applied: true, event, blockTime: receipt.blockTimestamp };
    },

    async timeout(handId) {
      const receipt = await sendTimeGated("timeout", encodeFunctionData({ abi: handLedgerAbi, functionName: "timeout", args: [handId] }), handId);
      return { ...need(actedOf(receipt, handId), "Acted"), blockTime: receipt.blockTimestamp };
    },

    async settle(handId, serverSeed) {
      const receipt = await send("settle", encodeFunctionData({ abi: handLedgerAbi, functionName: "settle", args: [handId, serverSeed] }), handId);
      for (const log of logsOf(receipt)) {
        if (log.eventName === "HandSettled" && log.args.handId === handId) {
          const done: SettledEvent = { kind: "settled", rake: log.args.rake, uncalled: log.args.uncalled, payouts: [...log.args.payouts] };
          return { ...included(receipt), ...done };
        }
        if (log.eventName === "HandVoided" && log.args.handId === handId) {
          const done: VoidedEvent = { kind: "voided", reason: log.args.reason, refunds: [...log.args.refunds] };
          return { ...included(receipt), ...done };
        }
      }
      return missing("HandSettled");
    },

    async voidHand(handId) {
      const receipt = await sendTimeGated("voidHand", encodeFunctionData({ abi: handLedgerAbi, functionName: "voidHand", args: [handId] }), handId);
      for (const log of logsOf(receipt)) {
        if (log.eventName === "HandVoided" && log.args.handId === handId) {
          return { ...included(receipt), kind: "voided" as const, reason: log.args.reason, refunds: [...log.args.refunds] };
        }
      }
      return missing("HandVoided");
    },

    async buyIn(call: BuyInCall) {
      return included(await send("buyIn", callData(call)));
    },

    async requestLeave(call: LeaveCall) {
      return included(await send("requestLeave", callData(call)));
    },

    async sweepAndClaim(table, { rake, fees }): Promise<void> {
      // Only the relayer sweeps and claims, so this is never a race; the Nothing errors just mean it was already taken.
      // The two touch different balances, so each can be simulated without the other.
      const wanted = [
        ...(rake ? [{ kind: "sweepRake" as const, nothing: "NothingToSweep" }] : []),
        ...(fees ? [{ kind: "claimHandFees" as const, nothing: "NothingToClaim" }] : []),
      ];
      const calls = await Promise.all(
        wanted.map(async ({ kind, nothing }) => {
          const data = encodeFunctionData({ abi: handLedgerAbi, functionName: kind, args: [table] });
          return (await simulateData(data)) === nothing ? null : { kind, data };
        }),
      );
      const due = calls.filter((call) => call !== null);
      if (due.length > 0) await sendBurst(due, null);
    },

    halt: (reason: string) => relayer.halt(reason),

    async activeSessionKey(owner: Address): Promise<Address | null> {
      const [key, expiry] = await publicClient.readContract({
        address: playerVault,
        abi: playerVaultAbi,
        functionName: "sessionKeyOf",
        args: [owner],
      });
      const block = await publicClient.getBlock({ blockTag: "latest" });
      return key !== ZERO_ADDRESS && block.timestamp < expiry ? key : null;
    },

    // What buyIn would check of the player (TableVault: staff, session key, balance; PlayerVault: pause and flags), read for a
    // seat that is not free yet and so cannot be simulated. A player waits for it: viem's short retries.
    async claimBlocker(player, minBuyIn) {
      const client = publicClient.forPlayers ?? publicClient;
      const ledger = (functionName: "operator" | "treasury") => client.readContract({ address: handLedger, abi: handLedgerAbi, functionName });
      const vault = <F extends "paused" | "registry">(functionName: F) => client.readContract({ address: playerVault, abi: playerVaultAbi, functionName });
      const [operator, treasury, paused, registry, balance, [key, expiry], block] = await Promise.all([
        ledger("operator"),
        ledger("treasury"),
        vault("paused"),
        vault("registry"),
        client.readContract({ address: playerVault, abi: playerVaultAbi, functionName: "lobbyBalance", args: [player] }),
        client.readContract({ address: playerVault, abi: playerVaultAbi, functionName: "sessionKeyOf", args: [player] }),
        client.getBlock({ blockTag: "latest" }),
      ]);
      // loadTable refuses a table of another relayer, so the table's relayer is this one.
      if ([operator, treasury, relayerAddress].some((staff) => (staff as string).toLowerCase() === player.toLowerCase())) return "staff";
      if (paused) return "paused";
      const flags = await client.readContract({ address: registry as Address, abi: complianceRegistryAbi, functionName: "flagsOf", args: [player] });
      if (flags !== 0) return "flagged";
      if ((balance as bigint) < minBuyIn) return "balance";
      // A quiet chain makes no block, so its latest timestamp can be old: the later of the two clocks is used.
      const now = BigInt(Math.max(Number(block.timestamp), Math.floor(Date.now() / 1000)));
      return key === ZERO_ADDRESS || (expiry as bigint) < now + BigInt(CLAIM_KEY_MARGIN_SECONDS) ? "sessionKey" : null;
    },

    async removeSeat(table, seat) {
      const data = removeSeatData(table, seat);
      // A seat its player already left costs no reverted transaction. A node that cannot answer says nothing about the seat.
      if ((await simulateData(data).catch(() => null)) !== null) throw new CallRevertedError("removeSeat");
      return included(await send("removeSeat", data));
    },

    async setBlindLevel(table, level) {
      const data = encodeFunctionData({ abi: handLedgerAbi, functionName: "setBlindLevel", args: [table, level] });
      if ((await simulateData(data)) !== null) return null;
      for (const log of logsOf(await send("setBlindLevel", data))) {
        if (log.eventName === "BlindsChanged" && log.args.table === table) {
          return { level: log.args.level, smallBlind: log.args.smallBlind, bigBlind: log.args.bigBlind };
        }
      }
      return missing("BlindsChanged");
    },
  };
}
