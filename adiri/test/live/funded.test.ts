import { fileURLToPath } from "node:url";
import {
  bytesToHex,
  createPublicClient,
  createTestClient,
  encodeFunctionData,
  keccak256,
  parseEther,
  parseEventLogs,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { limitedTransport } from "../../src/client.js";
import { diffFeatures, readPinned, writePinned } from "../../src/features.js";
import {
  ACTION_TYPES,
  HAND_BET,
  HAND_RAKE_BPS,
  HAND_RAKE_CAP,
  HAND_START_STACK,
  actionDomain,
  burstOrderProblems,
  derivedCostWei,
  expectedSettlement,
  planActs,
  seqOrderProblems,
  settlementProblems,
  transferProblems,
  findFoldedWinnerSalt,
  pinDecision,
  handSeeds,
  deployGasRequired,
  shortfallWei,
  worstCaseWei,
  MAX_FEE_PER_GAS_WEI,
  type GasBudgetLine,
  type PlannedAct,
} from "../../src/funded.js";
import { classifyDelegationError, classifyEip170, classifyGapError } from "../../src/classify.js";
import { finishRun, runComplete, writeInProgress } from "../../src/finish.js";
import { loadTestKey } from "../../src/key.js";
import { FORK_RPC_URL, currentMode, rpcUrlFor } from "../../src/mode.js";
import { ADIRI, MAINNET, adiriChain, mainnetChain } from "../../src/network.js";
import { loadProbeArtifact } from "../../src/probeArtifact.js";
import { RATE_LIMIT_PER_SECOND } from "../../src/rate.js";
import { deal, deriveDeck, holeCommitment } from "../../src/reference/deck.js";
import { MAX_IN_FLIGHT, Rig, requireSuccess, type Confirmed } from "../../src/rig.js";
import { createRecorder, type EntryInput, type FeatureOutcome, type Recorder, type TxRecord } from "../../src/results.js";
import { createSigner, type Signer, type TxRequest } from "../../src/signer.js";

// Funded suite. Started by scripts/run-live.ts fork (ADIRI_MODE=fork, anvil fork) or funded (ADIRI_MODE=real).
// The tests run in order and share one nonce line, signed by the test key. Never run in real mode while the wallet is empty.
const FORK_BALANCE = parseEther("1000");
const TRANSFER_WEI = 3n;
const TRANSFER_GAS = 21_000n;
// Explicit gas limits, so the worst-case budget below is exact. Observed gas is far lower; these only bound the spend.
const GAS = {
  openHand: 1_000_000n,
  startHand: 600_000n,
  dealHolePerSeat: 500_000n,
  dealHoleHashed: 300_000n,
  dealStreet: 150_000n,
  act: 150_000n,
  settle: 2_000_000n,
  rankHandsTx: 1_000_000n,
} as const;
const DEPLOY_GAS = 4_000_000n;
const BURST_ACTS = 40;
const BURST_SEATS = 4;
const MAX_BURST = 60;
const EIP170_LIMIT = 24_576;
const OVERSIZED_RUNTIME = EIP170_LIMIT + 1;
// PUSH2 <size>, PUSH0, RETURN: returns <size> zeroed bytes of memory as the runtime code.
const LIMIT_INITCODE: Hex = "0x6160005ff3"; // 0x6000 = 24576 bytes: exactly at the limit, must deploy
const OVERSIZED_INITCODE: Hex = "0x6160015ff3"; // 0x6001 = 24577 bytes: one over the limit
const INITCODE_BYTES = 5;
// deployGasRequired(5, 24577) = 21000 + 32000 + 80 + 2 + 5 + (3 * 769 + 769 * 769 / 512 = 3462) + 200 * 24577 (= 4,915,400)
// = 4,971,949 gas, so 6,000,000 leaves about 1.03 M of margin: an out-of-gas revert cannot be mistaken for the size limit.
// The control deployment of exactly 24,576 bytes with the same gas limit must also succeed before the oversized one is judged.
const OVERSIZED_GAS = 6_000_000n;
const DELEGATION_GAS = 100_000n;
const DELEGATION_PREFIX = "0xef0100";
const DEADLINE_SECONDS = 86_400n;
const GAP_WAIT_MS = 120_000;
const RAKE_CAP_BET = 400n;
const FUNDED_FEATURES_PATH = fileURLToPath(new URL("../../expected/features.funded.json", import.meta.url));

const ID_ACT = 1n;
const ID_DEAL_PER_SEAT = 2n;
const ID_DEAL_HASHED = 3n;
const ID_SETTLE_BASE = 100n;
const ID_BURST = 900n;
const DEAL_SEATS = 6;

interface Hand {
  id: bigint;
  seats: number;
  serverSeed: Hex;
  playerSeeds: Hex[];
  keys: Hex[];
}

function makeHand(id: bigint, seats: number, salt = 0): Hand {
  return { id, seats, ...handSeeds(id, seats, salt), keys: Array.from({ length: seats }, () => generatePrivateKey()) };
}

interface Scenario {
  key: string;
  entryId: string;
  id: bigint;
  seats: number;
  bet: bigint;
  salt: number;
  foldedWins: boolean;
  capHit: boolean;
  ranking: boolean;
}

// The 6-seat hand is searched so that the folded seat holds the best 7 cards: the winner mask then proves a fold wins nothing.
const SCENARIOS: Scenario[] = [
  { key: "settle2", entryId: "settle.seats2.gas", id: ID_SETTLE_BASE + 2n, seats: 2, bet: HAND_BET, salt: 0, foldedWins: false, capHit: false, ranking: true },
  { key: "settle6", entryId: "settle.seats6.gas", id: ID_SETTLE_BASE + 6n, seats: 6, bet: HAND_BET, salt: findFoldedWinnerSalt(ID_SETTLE_BASE + 6n, 6), foldedWins: true, capHit: false, ranking: true },
  { key: "settle9", entryId: "settle.seats9.gas", id: ID_SETTLE_BASE + 9n, seats: 9, bet: HAND_BET, salt: 0, foldedWins: false, capHit: false, ranking: true },
  { key: "settleRakeCap2", entryId: "settle.rakeCap.seats2.gas", id: ID_SETTLE_BASE + 12n, seats: 2, bet: RAKE_CAP_BET, salt: 0, foldedWins: false, capHit: true, ranking: false },
];

/** Every gas limit the run can send, with how many times; the preflight checks the balance covers this at the fee ceiling. */
function gasBudgetLines(): GasBudgetLine[] {
  const settleActs = SCENARIOS.reduce((n, sc) => n + planActs(sc.seats, sc.bet).length, 0);
  const hands = 1 + 2 + SCENARIOS.length + 1; // act hand, two deal hands, the settle hands, the burst hand
  return [
    { gas: DEPLOY_GAS, count: 1 },
    { gas: TRANSFER_GAS, count: 3 }, // the transfer test and the two gap-test transfers
    { gas: GAS.openHand, count: hands },
    { gas: GAS.startHand, count: hands },
    { gas: GAS.dealHolePerSeat, count: 1 + SCENARIOS.length },
    { gas: GAS.dealHoleHashed, count: 1 },
    { gas: GAS.dealStreet, count: 3 + 3 * SCENARIOS.length },
    { gas: GAS.act, count: 2 + settleActs + BURST_ACTS },
    { gas: GAS.settle, count: SCENARIOS.length },
    { gas: GAS.rankHandsTx, count: SCENARIOS.filter((sc) => sc.ranking).length },
    { gas: OVERSIZED_GAS, count: 2 },
    { gas: DELEGATION_GAS, count: 1 },
  ];
}

describe.skipIf(process.env.ADIRI_LIVE !== "1")("adiri funded", () => {
  const mode = process.env.ADIRI_LIVE === "1" ? currentMode() : "real";
  const rpcUrl = rpcUrlFor(mode);
  const artifact = loadProbeArtifact();
  const where = mode === "fork" ? `ANVIL FORK of the Adiri RPC at ${rpcUrl} (not the real chain)` : `public RPC ${rpcUrl}, not our own observer node`;
  const conditionsBase = `${where}, at most ${RATE_LIMIT_PER_SECOND} requests per second, probe contract (AdiriProbe), not the production contracts`;
  const evaluatorLabel = "probe evaluator, not the production HandEvaluator (counting evaluator)";
  let signer: Signer;
  let rig: Rig;
  let recorder: Recorder;
  let publicClient: PublicClient;
  let probe: Address;
  let anyFailed = false;
  let completed = false;
  let passedTests = 0;
  let expectedTests = 0;
  let recorderReady = false;
  let pinAction: "pin" | "compare" | "none" = "none";
  let pinObserved: Record<string, FeatureOutcome> | undefined;
  const failures: string[] = [];
  let startBalance = 0n;
  let latestTimestamp = 0n;
  const gasLedger = new Map<string, bigint>();
  let actHand: Hand;
  let actDeadline = 0n;
  let actPlanned: PlannedAct;

  const record = (entry: EntryInput, txs?: TxRecord[]): void => recorder.record({ ...entry, ...(txs !== undefined ? { txs } : {}) });

  const read = async <T>(functionName: string, args: readonly unknown[]): Promise<T> =>
    (await publicClient.readContract({ address: probe, abi: artifact.abi, functionName, args })) as T;

  const call = (functionName: string, args: readonly unknown[]): Hex => encodeFunctionData({ abi: artifact.abi, functionName, args });
  const request = (functionName: keyof typeof GAS, args: readonly unknown[]): TxRequest => ({ to: probe, data: call(functionName, args), gas: GAS[functionName] });

  const eventArgs = <T>(receipt: TransactionReceipt, eventName: string): T[] =>
    parseEventLogs({ abi: artifact.abi, logs: receipt.logs, eventName }).map((log) => log.args as unknown as T);

  const openRequest = (hand: Hand): TxRequest =>
    request("openHand", [hand.id, keccak256(hand.serverSeed), hand.keys.map((k) => privateKeyToAccount(k).address), HAND_START_STACK, HAND_RAKE_BPS, HAND_RAKE_CAP]);
  const startRequest = (hand: Hand): TxRequest => request("startHand", [hand.id, hand.playerSeeds]);

  const holeCommitments = (hand: Hand): Hex[] => {
    const { holes } = deal(deriveDeck(hand.serverSeed, hand.playerSeeds), hand.seats);
    return holes.map(([c1, c2], seat) => holeCommitment(hand.serverSeed, hand.id, seat, c1, c2));
  };

  const streetRequests = (hand: Hand): TxRequest[] => {
    const { board } = deal(deriveDeck(hand.serverSeed, hand.playerSeeds), hand.seats);
    const cards = [board.slice(0, 3), board.slice(3, 4), board.slice(4, 5)];
    return cards.map((c, i) => request("dealStreet", [hand.id, i + 1, bytesToHex(Uint8Array.from(c))]));
  };

  const signWith = async (key: Hex, hand: Hand, act: PlannedAct, deadline: bigint): Promise<Hex> => {
    const account = privateKeyToAccount(key);
    return account.signTypedData({
      domain: actionDomain(ADIRI.chainId, probe),
      types: ACTION_TYPES,
      primaryType: "Action",
      message: { table: probe, handId: hand.id, seq: act.seq, action: act.action, amount: act.amount, deadline },
    });
  };

  const signAct = (hand: Hand, act: PlannedAct, deadline: bigint): Promise<Hex> => signWith(hand.keys[act.seat] as Hex, hand, act, deadline);

  const actRequest = async (hand: Hand, act: PlannedAct, deadline: bigint): Promise<TxRequest> =>
    request("act", [hand.id, act.seq, act.action, act.amount, deadline, await signAct(hand, act, deadline)]);

  const deadlineNow = async (): Promise<bigint> => {
    latestTimestamp = (await publicClient.getBlock()).timestamp;
    return latestTimestamp + DEADLINE_SECONDS;
  };

  beforeAll(async () => {
    const key = loadTestKey();
    signer = await createSigner({ mode });
    publicClient = signer.publicClient;
    rig = new Rig(signer);
    recorder = createRecorder({ mode, suite: "funded", chainId: ADIRI.chainId, rpcUrl, testAddress: signer.address, key });
    recorderReady = true;
    recorder.setClientVersion(await publicClient.request({ method: "web3_clientVersion" }));
    // Decided before any transaction spends TEL.
    const decision = pinDecision(mode, process.env.ADIRI_PIN === "1", readPinned(FUNDED_FEATURES_PATH) !== undefined);
    if (decision.action === "refuse") {
      failures.push(`setup: ${decision.message}`);
      throw new Error(decision.message);
    }
    pinAction = decision.action;
  });

  beforeEach(async () => {
    await rig.resync();
    await rig.refreshFees();
  });

  afterEach((ctx) => {
    if (ctx.task.result?.state === "fail") {
      anyFailed = true;
      failures.push(`${ctx.task.name}: ${ctx.task.result.errors?.[0]?.message?.split("\n")[0] ?? "failed"}`);
      // vitest does not cancel a failed or timed-out async test: stop its rig from sending anything more.
      rig.poison(`test "${ctx.task.name}" failed`);
    } else {
      // During afterEach a passing test is still "run": only a failure has been recorded by now.
      passedTests += 1;
    }
    expectedTests = ctx.task.suite?.tasks.filter((t) => t.type === "test").length ?? 0;
    // Once a transaction was sent, keep this run's failed-shaped file current, so a killed process loses no hash.
    writeInProgress(recorder, { confirmed: rig.confirmedSoFar(), sentButUnconfirmed: rig.sentButUnconfirmed() });
  });

  afterAll(() => {
    if (!recorderReady) return;
    const state = {
      completed: runComplete(passedTests, expectedTests, anyFailed) && completed,
      failure: failures.length > 0 ? failures.join(" | ") : "the run did not complete (setup failed or a test did not run)",
      confirmed: rig.confirmedSoFar(),
      sentButUnconfirmed: rig.sentButUnconfirmed(),
    };
    // funded.json only when every test ran and passed. Any other ending writes this run's funded.<run>.failed.json,
    // which verify and report ignore, and nothing at all when the run sent and recorded nothing.
    finishRun(recorder, state);
    // The pin file comes after the results file, so a failed flush cannot leave a pin with no results. It never overwrites.
    if (state.completed && pinAction === "pin" && pinObserved !== undefined) writePinned(pinObserved, FUNDED_FEATURES_PATH, true);
  });

  it("1 preflight: the test wallet is funded", async () => {
    if (mode === "fork") {
      const testClient = createTestClient({ chain: adiriChain, mode: "anvil", transport: limitedTransport(FORK_RPC_URL) });
      await testClient.setBalance({ address: signer.address, value: FORK_BALANCE });
    }
    startBalance = await publicClient.getBalance({ address: signer.address });
    const lines = gasBudgetLines();
    const needed = worstCaseWei(lines, MAX_FEE_PER_GAS_WEI, TRANSFER_WEI + 2n);
    const missing = shortfallWei(startBalance, needed);
    if (missing > 0n) {
      throw new Error(`The test wallet ${signer.address} holds ${startBalance} wei; the run's worst case at ${MAX_FEE_PER_GAS_WEI} wei per gas is ${needed} wei: it is short by ${missing} wei, fund it first`);
    }
    record({
      id: "funded.preflight",
      label: "Test wallet balance before the funded run",
      value: startBalance,
      unit: "wei",
      sampleSize: 1,
      method: "eth_getBalance of the test address before any transaction",
      conditions: `${conditionsBase}; worst case at the fee ceiling ${needed} wei${mode === "fork" ? "; balance set with anvil_setBalance (fork only)" : ""}`,
    });
  });

  it("2 TEL transfer with exact fee accounting", async () => {
    const recipient = privateKeyToAccount(generatePrivateKey()).address;
    const [senderBefore, recipientBefore] = await Promise.all([
      publicClient.getBalance({ address: signer.address }),
      publicClient.getBalance({ address: recipient }),
    ]);
    const c = await rig.confirm(await rig.send({ to: recipient, value: TRANSFER_WEI, gas: TRANSFER_GAS }));
    expect(c.receipt.status).toBe("success");
    const [senderAfter, recipientAfter] = await Promise.all([
      publicClient.getBalance({ address: signer.address }),
      publicClient.getBalance({ address: recipient }),
    ]);
    expect(
      transferProblems({
        senderBefore,
        senderAfter,
        recipientBefore,
        recipientAfter,
        value: TRANSFER_WEI,
        gasUsed: c.receipt.gasUsed,
        effectiveGasPrice: c.receipt.effectiveGasPrice,
      }),
    ).toEqual([]);
    gasLedger.set("transfer", c.receipt.gasUsed);
    const method = "balances before and after; recipient gain must equal value, sender loss must equal value + gasUsed x effectiveGasPrice exactly";
    record({ id: "transfer.gas", label: "Gas used by a plain TEL transfer", value: c.receipt.gasUsed, unit: "gas", sampleSize: 1, method, conditions: conditionsBase }, [c.record]);
    record({
      id: "transfer.fee",
      label: "Fee paid by a plain TEL transfer (gasUsed x effectiveGasPrice)",
      value: c.receipt.gasUsed * c.receipt.effectiveGasPrice,
      unit: "wei",
      sampleSize: 1,
      method,
      conditions: `effective gas price ${c.receipt.effectiveGasPrice} wei; ${conditionsBase}`,
    });
    record({
      id: "transfer.receiptTime",
      label: "Time from send to receipt of a plain transfer",
      value: c.receiptMs,
      unit: "ms",
      sampleSize: 1,
      method: "wall clock from just before eth_sendRawTransaction until the receipt poll returns; includes the 1 s receipt polling interval",
      conditions: conditionsBase,
    });
  });

  it("3 deploy AdiriProbe", async () => {
    const c = await rig.sendAndConfirm({ data: artifact.bytecode });
    expect(c.receipt.status).toBe("success");
    probe = c.receipt.contractAddress as Address;
    expect(probe).toBeDefined();
    const code = await publicClient.getCode({ address: probe });
    const size = code === undefined ? 0 : (code.length - 2) / 2;
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThanOrEqual(EIP170_LIMIT);
    gasLedger.set("deploy", c.receipt.gasUsed);
    record({ id: "deploy.gas", label: "Gas used to deploy AdiriProbe", value: c.receipt.gasUsed, unit: "gas", sampleSize: 1, method: "receipt gasUsed of the creation transaction from the forge artifact", conditions: conditionsBase }, [c.record]);
    record({ id: "deploy.codeSize", label: "AdiriProbe runtime code size", value: size, unit: "bytes", sampleSize: 1, method: "eth_getCode length at the deployed address", conditions: conditionsBase });
  });

  it("4 act-shaped call: EIP-712 Action signed by a session key, checked on chain", async () => {
    const hand = makeHand(ID_ACT, 2);
    const deadline = await deadlineNow();
    const act: PlannedAct = { seq: 0, seat: 0, action: 1, amount: HAND_BET };
    actHand = hand;
    actDeadline = deadline;
    actPlanned = act;
    const setup = await rig.pipeline([openRequest(hand), startRequest(hand)]);
    requireSuccess(setup, "act setup");
    const c = await rig.sendAndConfirm(await actRequest(hand, act, deadline));
    expect(c.receipt.status).toBe("success");
    const acted = eventArgs<{ handId: bigint; seq: number; seat: number; action: number; amount: bigint }>(c.receipt, "Acted");
    expect(acted).toHaveLength(1);
    expect(acted[0]).toMatchObject({ handId: hand.id, seq: 0, seat: 0, action: 1, amount: HAND_BET });
    expect(await read<bigint>("stackOf", [hand.id, 0])).toBe(HAND_START_STACK - HAND_BET);
    expect(await read<bigint>("committedOf", [hand.id, 0])).toBe(HAND_BET);
    expect(await read<number>("nextSeq", [hand.id])).toBe(1);
    // The same call signed by the wrong key must revert in an eth_call (BadSigner): no transaction is sent.
    const second: PlannedAct = { seq: 1, seat: 1, action: 1, amount: HAND_BET };
    const wrongSignature = await signWith(hand.keys[0] as Hex, hand, second, deadline);
    await expect(
      publicClient.call({ to: probe, account: signer.address, data: call("act", [hand.id, second.seq, second.action, second.amount, deadline, wrongSignature]) }),
    ).rejects.toThrow(/BadSigner|revert/i);
    gasLedger.set("act", c.receipt.gasUsed);
    record(
      { id: "act.gas", label: "Gas used by one act call (EIP-712 signature check, first act of a hand)", value: c.receipt.gasUsed, unit: "gas", sampleSize: 1, method: "receipt gasUsed; the Action typed data was signed by an in-test session key, never the test key; Acted event, stack and committed checked on chain", conditions: conditionsBase },
      [...setup.map((s) => s.record), c.record],
    );
  });

  it("5 first included wins: a repeated seq succeeds as a transaction and changes nothing", async () => {
    const hand = actHand;
    const deadline = actDeadline;
    const act = actPlanned;
    const duplicate = await actRequest(hand, act, deadline);
    const simulated = await publicClient.simulateContract({
      address: probe,
      abi: artifact.abi,
      functionName: "act",
      args: [hand.id, act.seq, act.action, act.amount, deadline, await signAct(hand, act, deadline)],
      account: signer.account,
    });
    expect(simulated.result).toBe(false);
    const c = await rig.sendAndConfirm(duplicate);
    expect(c.receipt.status).toBe("success");
    expect(eventArgs(c.receipt, "Acted")).toHaveLength(0);
    expect(await read<number>("nextSeq", [hand.id])).toBe(1);
    expect(await read<bigint>("stackOf", [hand.id, 0])).toBe(HAND_START_STACK - HAND_BET);
    record(
      { id: "act.duplicateSeq.gas", label: "Gas used by a repeated seq (returns false, no Acted event, nextSeq unchanged)", value: c.receipt.gasUsed, unit: "gas", sampleSize: 1, method: "eth_call result false, then the same signed act sent as a transaction; status success, no Acted log, nextSeq and stack unchanged (PLAN section 3.2)", conditions: conditionsBase },
      [c.record],
    );
  });

  it("6 hole commitments (per seat versus hashed) and the three streets, 6 seats", async () => {
    const perSeat = makeHand(ID_DEAL_PER_SEAT, DEAL_SEATS);
    const hashed = makeHand(ID_DEAL_HASHED, DEAL_SEATS);
    const a = await rig.pipeline([
      openRequest(perSeat),
      startRequest(perSeat),
      request("dealHolePerSeat", [perSeat.id, holeCommitments(perSeat)]),
      ...streetRequests(perSeat),
    ]);
    requireSuccess(a, "per seat deal");
    const b = await rig.pipeline([openRequest(hashed), startRequest(hashed), request("dealHoleHashed", [hashed.id, holeCommitments(hashed)])]);
    requireSuccess(b, "hashed deal");
    const gas = (list: Confirmed[], i: number): bigint => (list[i] as Confirmed).receipt.gasUsed;
    const method = "receipt gasUsed; commitments and board cards come from the TypeScript reference deck";
    record({ id: "deal.holePerSeat6", label: "dealHolePerSeat gas, 6 seats (one storage slot per seat)", value: gas(a, 2), unit: "gas", sampleSize: 1, method, conditions: conditionsBase }, a.map((x) => x.record));
    record({ id: "deal.holeHashed6", label: "dealHoleHashed gas, 6 seats (one slot, commitments in the event)", value: gas(b, 2), unit: "gas", sampleSize: 1, method, conditions: conditionsBase }, b.map((x) => x.record));
    record({ id: "deal.flop", label: "dealStreet gas, flop (3 cards)", value: gas(a, 3), unit: "gas", sampleSize: 1, method, conditions: conditionsBase });
    record({ id: "deal.turn", label: "dealStreet gas, turn (1 card)", value: gas(a, 4), unit: "gas", sampleSize: 1, method, conditions: conditionsBase });
    record({ id: "deal.river", label: "dealStreet gas, river (1 card)", value: gas(a, 5), unit: "gas", sampleSize: 1, method, conditions: conditionsBase });
  });

  it("7 settle-shaped full hands for 2, 6 and 9 seats, a folded best hand and a capped rake, checked against the TypeScript reference", async () => {
    for (const sc of SCENARIOS) {
      const { seats } = sc;
      const hand = makeHand(sc.id, seats, sc.salt);
      const deadline = await deadlineNow();
      const acts = planActs(seats, sc.bet);
      const actRequests = await Promise.all(acts.map((a) => actRequest(hand, a, deadline)));
      const phase = await rig.pipeline([
        openRequest(hand),
        startRequest(hand),
        request("dealHolePerSeat", [hand.id, holeCommitments(hand)]),
        ...actRequests,
        ...streetRequests(hand),
      ]);
      requireSuccess(phase, `settle setup ${seats} seats`);
      const settle = await rig.sendAndConfirm({ to: probe, data: call("settle", [hand.id, hand.serverSeed]), gas: GAS.settle });
      expect(settle.receipt.status).toBe("success");
      const settled = eventArgs<{ rake: bigint; winnerMask: number }>(settle.receipt, "Settled");
      expect(settled, "the hand was voided instead of settled").toHaveLength(1);
      const stacks = await Promise.all(Array.from({ length: seats }, (_, s) => read<bigint>("stackOf", [hand.id, s])));
      const expected = expectedSettlement({ serverSeed: hand.serverSeed, playerSeeds: hand.playerSeeds, acts, startStack: HAND_START_STACK, rakeBps: HAND_RAKE_BPS, rakeCap: HAND_RAKE_CAP });
      const observed = { mask: (settled[0] as { winnerMask: number }).winnerMask, rake: (settled[0] as { rake: bigint }).rake, stacks };
      expect(settlementProblems(expected, observed, HAND_START_STACK)).toEqual([]);
      if (sc.foldedWins) {
        // Seat 0 folded and holds the strictly best 7 cards: it must not be in the winner mask.
        expect(expected.scores[0]).toBeGreaterThan(Math.max(...expected.scores.slice(1)));
        expect(observed.mask & 1).toBe(0);
      }
      if (sc.capHit) {
        const pot = acts.reduce((n, a) => n + a.amount, 0n);
        expect((pot * BigInt(HAND_RAKE_BPS)) / 10_000n).toBeGreaterThan(HAND_RAKE_CAP);
        expect(observed.rake).toBe(HAND_RAKE_CAP);
      }
      gasLedger.set(sc.key, settle.receipt.gasUsed);
      const setupTxs = phase.map((p) => p.record);
      const extra = `${sc.foldedWins ? "; seat 0 folded while holding the best 7 cards and is not in the winner mask" : ""}${sc.capHit ? `; the pot ${acts.reduce((n, a) => n + a.amount, 0n)} makes the rake hit the cap ${HAND_RAKE_CAP}` : ""}`;
      record(
        {
          id: sc.entryId,
          label: `Settle-shaped call gas, ${seats} seats${sc.capHit ? ", rake at the cap" : ""}, ${evaluatorLabel}`,
          value: settle.receipt.gasUsed,
          unit: "gas",
          sampleSize: 1,
          method: `settle(serverSeed): seed check, Fisher-Yates deck, ${seats}-seat 7-card ranking by the counting evaluator, single pot, payout; winner mask ${observed.mask} and rake ${observed.rake} equal the brute-force TypeScript reference, chips conserved${extra}`,
          conditions: `${seats} seats, ${acts.length} acts, ${conditionsBase}`,
        },
        [...setupTxs, settle.record],
      );
      if (!sc.ranking) continue;
      const rank = await rig.sendAndConfirm({ to: probe, data: call("rankHandsTx", [hand.serverSeed, hand.playerSeeds]), gas: GAS.rankHandsTx });
      expect(rank.receipt.status).toBe("success");
      const ranked = eventArgs<{ scores: readonly number[] }>(rank.receipt, "HandsRanked");
      expect(ranked[0]?.scores.map(Number)).toEqual(expected.scores);
      gasLedger.set(`rank${seats}`, rank.receipt.gasUsed);
      record(
        {
          id: `rank.seats${seats}.gas`,
          label: `Ranking alone gas (rankHandsTx: deck derivation plus ranking), ${seats} seats, ${evaluatorLabel}`,
          value: rank.receipt.gasUsed,
          unit: "gas",
          sampleSize: 1,
          method: `receipt gasUsed of rankHandsTx, ${seats} seats, scores equal the TypeScript reference`,
          conditions: `${seats} seats, ${conditionsBase}`,
        },
        [rank.record],
      );
    }
  });

  it("8 burst from one key: lands in game order", async () => {
    expect(BURST_ACTS).toBeLessThanOrEqual(MAX_BURST);
    const hand = makeHand(ID_BURST, BURST_SEATS);
    const deadline = await deadlineNow();
    const setup = await rig.pipeline([openRequest(hand), startRequest(hand)]);
    requireSuccess(setup, "burst setup");
    const acts: PlannedAct[] = Array.from({ length: BURST_ACTS }, (_, seq) => ({ seq, seat: seq % BURST_SEATS, action: 1, amount: 1n }));
    const requests = await Promise.all(acts.map((a) => actRequest(hand, a, deadline)));
    const baseFeeBefore = (await publicClient.getBlock()).baseFeePerGas ?? 0n;
    const confirmed = await rig.pipeline(requests);
    const first = confirmed[0] as Confirmed;
    const last = confirmed[confirmed.length - 1] as Confirmed;
    const wallMs = last.sentAt + last.receiptMs - first.sentAt;
    const baseFeeAfter = (await publicClient.getBlock()).baseFeePerGas ?? 0n;
    requireSuccess(confirmed, "burst");
    expect(burstOrderProblems(confirmed.map((c) => ({ nonce: c.nonce, blockNumber: c.receipt.blockNumber, transactionIndex: c.receipt.transactionIndex })))).toEqual([]);
    const applied = confirmed
      .map((c) => ({ block: c.receipt.blockNumber, index: c.receipt.logs[0]?.logIndex ?? -1, seq: eventArgs<{ seq: number }>(c.receipt, "Acted")[0]?.seq ?? -1 }))
      .sort((x, y) => (x.block === y.block ? x.index - y.index : x.block < y.block ? -1 : 1));
    const seqs = applied.map((a) => a.seq);
    expect(seqs).toHaveLength(BURST_ACTS);
    expect(seqOrderProblems(seqs)).toEqual([]);
    expect(await read<number>("nextSeq", [hand.id])).toBe(BURST_ACTS);
    const blocks = confirmed.map((c) => c.receipt.blockNumber);
    const spanned = blocks.reduce((a, b) => (b > a ? b : a)) - blocks.reduce((a, b) => (b < a ? b : a)) + 1n;
    const method = `${BURST_ACTS} signed act calls sent from the one test key with explicit rising nonces, without waiting for receipts in between, in chunks of at most ${MAX_IN_FLIGHT} pending transactions per sender (our own ${RATE_LIMIT_PER_SECOND} requests per second limiter spaces the sends); then all receipts read; the game-order check covers all chunks together. Time to receipt includes the 1 s receipt polling interval. Assert (blockNumber, transactionIndex) rises strictly with the nonce and every act applied in seq order (PLAN section 3.3)`;
    record({ id: "burst.wall", label: "Burst wall time, first send to last receipt", value: wallMs, unit: "ms", sampleSize: BURST_ACTS, method, conditions: conditionsBase }, confirmed.map((c) => c.record));
    record({ id: "burst.blocks", label: "Blocks spanned by the burst", value: spanned, unit: "blocks", sampleSize: BURST_ACTS, method, conditions: conditionsBase });
    record({ id: "burst.baseFeeBefore", label: "Base fee per gas just before the burst", value: baseFeeBefore, unit: "wei", sampleSize: 1, method: "eth_getBlockByNumber latest baseFeePerGas", conditions: conditionsBase });
    record({ id: "burst.baseFeeAfter", label: "Base fee per gas just after the burst", value: baseFeeAfter, unit: "wei", sampleSize: 1, method: "eth_getBlockByNumber latest baseFeePerGas", conditions: conditionsBase });
  });

  it("9 gapped nonce: nonce N+1 first, then N", async () => {
    const n = await rig.resync();
    const to = privateKeyToAccount(generatePrivateKey()).address;
    const tx = (): TxRequest => ({ to, value: 1n, gas: TRANSFER_GAS });
    const gapProbe = await rig.probe(n + 1, TRANSFER_GAS, () => signer.send({ ...tx(), ...rig.feeFields(), nonce: n + 1 }));
    if (!gapProbe.ok && classifyGapError(gapProbe.message) === "unclassified") {
      rig.poison("the gapped send failed for a reason that is not a nonce answer");
      throw new Error(`The gapped send failed with an unclassified error, not recorded as a feature: ${gapProbe.message.split("\n")[0]}`);
    }
    const confirmed: Confirmed[] = [];
    try {
      // Always fill the gap, so nothing stays stuck behind it.
      const filler = await rig.send(tx(), n);
      confirmed.push(await rig.confirm(filler));
      if (gapProbe.ok) confirmed.push(await rig.confirm(gapProbe.sent, GAP_WAIT_MS));
    } finally {
      await rig.resync();
    }
    requireSuccess(confirmed, "gapped nonce");
    const accepted = gapProbe.ok;
    recorder.feature("nonce.gapAccepted", accepted ? "present" : "absent");
    record(
      {
        id: "nonce.gap",
        label: "A transaction with nonce N+1 sent before nonce N",
        value: accepted ? "accepted" : "rejected",
        unit: "text",
        sampleSize: 1,
        method: `eth_sendRawTransaction with nonce N+1, outcome recorded (a refusal counts only when the error names the nonce as too high, a gap or not the next), then nonce N sent so nothing stays stuck; the gapped transaction is awaited for at most ${GAP_WAIT_MS / 1000} s after nonce N is mined`,
        conditions: `${accepted ? "the RPC accepted it and it was mined after nonce N" : `the RPC refused it: ${gapProbe.ok ? "" : gapProbe.message.split("\n")[0]}`}; ${conditionsBase}`,
      },
      confirmed.map((c) => c.record),
    );
  });

  it("10 EIP-170: a deployment whose runtime code is 24,577 bytes", async () => {
    expect(OVERSIZED_GAS).toBeGreaterThan(deployGasRequired(INITCODE_BYTES, OVERSIZED_RUNTIME));
    const txs: TxRecord[] = [];
    // Control: exactly 24,576 bytes with the same gas limit must deploy, so out of gas cannot pass as enforcement.
    const control = await rig.sendAndConfirm({ data: LIMIT_INITCODE, gas: OVERSIZED_GAS });
    txs.push(control.record);
    const controlCode = await publicClient.getCode({ address: control.receipt.contractAddress as Address });
    expect(control.receipt.status, "the control deployment at exactly the limit failed").toBe("success");
    expect((controlCode?.length ?? 2) - 2).toBe(EIP170_LIMIT * 2);

    const nonce = rig.takeNonce();
    const result = await rig.probe(nonce, OVERSIZED_GAS, () => signer.send({ data: OVERSIZED_INITCODE, gas: OVERSIZED_GAS, ...rig.feeFields(), nonce }));
    let verdict: ReturnType<typeof classifyEip170>;
    let detail: string;
    if (!result.ok) {
      verdict = classifyEip170({ kind: "error", message: result.message }, OVERSIZED_RUNTIME);
      detail = `the RPC refused it: ${result.message.split("\n")[0]}`;
      await rig.resync();
    } else {
      const c = await rig.confirm(result.sent);
      txs.push(c.record);
      const code = c.receipt.status === "success" ? await publicClient.getCode({ address: c.receipt.contractAddress as Address }) : undefined;
      const deployedBytes = code === undefined ? 0 : (code.length - 2) / 2;
      verdict = classifyEip170({ kind: "mined", status: c.receipt.status, deployedBytes }, OVERSIZED_RUNTIME);
      detail = c.receipt.status === "reverted" ? "the transaction was included and reverted (the same gas limit deployed the 24,576-byte control)" : `deployed runtime size ${deployedBytes} bytes`;
    }
    if (verdict === "unclassified") {
      rig.poison("the oversized deployment outcome is not a clear feature answer");
      throw new Error(`Unclassified EIP-170 outcome, not recorded as a feature: ${detail}`);
    }
    recorder.feature("limit.eip170Enforced", verdict === "enforced" ? "present" : "absent");
    record(
      {
        id: "limit.eip170",
        label: `Deployment with ${OVERSIZED_RUNTIME} bytes of runtime code (limit ${EIP170_LIMIT})`,
        value: verdict === "enforced" ? "rejected" : "accepted",
        unit: "text",
        sampleSize: 1,
        method: `tiny initcode that RETURNs ${OVERSIZED_RUNTIME} zeroed bytes with gas limit ${OVERSIZED_GAS} (the need is ${deployGasRequired(INITCODE_BYTES, OVERSIZED_RUNTIME)}), after a control deployment of exactly ${EIP170_LIMIT} bytes with the same limit; enforced only for a reverted receipt or an RPC error naming the code size`,
        conditions: `${detail}; ${conditionsBase}`,
      },
      txs,
    );
  });

  it("11 EIP-7702 probe: a type-4 transaction delegating a throwaway account to the probe", async () => {
    const throwaway = privateKeyToAccount(generatePrivateKey());
    const txs: TxRecord[] = [];
    let outcome: "present" | "absent" | "unsupported";
    let detail: string;
    const authorization = await throwaway.signAuthorization({ chainId: ADIRI.chainId, contractAddress: probe, nonce: 0 });
    const nonce = rig.takeNonce();
    const result = await rig.probe(nonce, DELEGATION_GAS, () =>
      signer.guard(() =>
        signer.walletClient.sendTransaction({ account: signer.account, chain: signer.chain, authorizationList: [authorization], to: signer.address, value: 0n, gas: DELEGATION_GAS, nonce, ...rig.feeFields() }),
      ),
    );
    if (!result.ok) {
      if (classifyDelegationError(result.message) !== "unsupported") {
        rig.poison("the type-4 send failed for a reason that is not a transaction-type answer");
        await rig.resync();
        throw new Error(`The type-4 send failed with an unclassified error, not recorded as a feature: ${result.message.split("\n")[0]}`);
      }
      await rig.resync();
      outcome = "unsupported";
      detail = `the RPC refused the type-4 transaction: ${result.message.split("\n")[0]}`;
    } else {
      const c = await rig.confirm(result.sent);
      txs.push(c.record);
      expect(c.receipt.status).toBe("success");
      const code = await publicClient.getCode({ address: throwaway.address });
      const delegated = code !== undefined && code.toLowerCase() === `${DELEGATION_PREFIX}${probe.slice(2).toLowerCase()}`;
      outcome = delegated ? "present" : "absent";
      detail = `code at the throwaway address: ${code === undefined || code === "0x" ? "none" : code}`;
    }
    recorder.feature("eip7702.delegation", outcome);
    record(
      {
        id: "features.eip7702",
        label: "EIP-7702 delegation by a type-4 transaction",
        value: outcome,
        unit: "text",
        sampleSize: 1,
        method: "type-4 transaction from the test wallet with an authorization signed by a throwaway in-test key (not the test key) pointing at the deployed probe; eth_getCode of the throwaway address afterwards must be 0xef0100 plus the probe address. Unsupported counts only for an RPC error naming the transaction type or the authorization list",
        conditions: `${detail}; ${conditionsBase}`,
      },
      txs.length > 0 ? txs : undefined,
    );
  });

  it("12 derived cost: gas x the mainnet base fee", async () => {
    const mainnetRpc = MAINNET.rpcUrls[0];
    if (mainnetRpc === undefined) throw new Error("mainnet preset has no RPC URL");
    const mainnet = createPublicClient({ chain: mainnetChain, transport: limitedTransport(mainnetRpc) });
    expect(await mainnet.getChainId()).toBe(MAINNET.chainId);
    const block = await mainnet.getBlock();
    const baseFee = block.baseFeePerGas;
    expect(baseFee).not.toBeNull();
    if (baseFee === null) return;
    for (const [key, label] of [
      ["act", "one act call"],
      ["settle2", "a settle-shaped call, 2 seats"],
      ["settle6", "a settle-shaped call, 6 seats"],
      ["settle9", "a settle-shaped call, 9 seats"],
    ] as const) {
      const gas = gasLedger.get(key);
      expect(gas, `gas for ${key} was not measured`).toBeDefined();
      record({
        id: `cost.derived.${key}`,
        label: `derived: cost of ${label}, gas x the mainnet base fee${key.startsWith("settle") ? `, ${evaluatorLabel}` : ""}`,
        value: derivedCostWei(gas as bigint, baseFee),
        unit: "wei",
        sampleSize: 1,
        method: `measured gas ${gas} multiplied by the mainnet base fee ${baseFee} wei at mainnet block ${block.number}, read live and read-only with a plain public client`,
        conditions: `derived, not measured: Adiri's own base fee says nothing about cost. Gas from ${conditionsBase}`,
      });
    }
  });

  it("the run stayed within its planned gas limits", () => {
    const planned = gasBudgetLines().reduce((sum, line) => sum + line.gas * BigInt(line.count), 0n);
    expect(rig.gasLimitCommitted).toBeLessThanOrEqual(planned);
    expect(rig.poisoned).toBeUndefined();
  });

  it("observed features match the pinned funded list", () => {
    const observed = recorder.features();
    if (pinAction === "pin") {
      pinObserved = observed;
    } else if (pinAction === "none") {
      // A fork's outcomes come from anvil, not from Adiri: they are recorded but never compared with the real pins.
      expect(Object.keys(observed).sort()).toEqual(["eip7702.delegation", "limit.eip170Enforced", "nonce.gapAccepted"]);
    } else {
      const pinned = readPinned(FUNDED_FEATURES_PATH);
      expect(pinned).toBeDefined();
      expect(diffFeatures(observed, pinned ?? {})).toEqual([]);
    }
    completed = true;
  });
});
