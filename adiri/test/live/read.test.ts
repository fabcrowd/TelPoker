import type { PublicClient } from "viem";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createReadClient } from "../../src/client.js";
import { diffFeatures, readPinned, writePinned } from "../../src/features.js";
import { currentMode, rpcUrlFor } from "../../src/mode.js";
import { ADIRI, explorerRoot } from "../../src/network.js";
import {
  CREATE2_DEPLOYER,
  ENTRY_POINT_V06,
  ENTRY_POINT_V07,
  MULTICALL3,
  OPCODE_PROBES,
  buildPrecompileProbes,
} from "../../src/probes.js";
import { RATE_LIMIT_PER_SECOND } from "../../src/rate.js";
import { createRecorder } from "../../src/results.js";
import { blockIntervalStats, summarize } from "../../src/stats.js";

// Read-only suite against the real Adiri RPC. Started by scripts/run-live.ts read (ADIRI_LIVE=1, ADIRI_MODE=real).
const SAMPLE_BLOCKS = 120;
const HASH_RECHECK_BLOCKS = 20;
const HASH_RECHECK_DELAY_MS = 30_000;
const ADVANCE_WAIT_MS = 6_000;
const ADVANCE_MAX_WAIT_MS = 120_000;
const EXPLORER_LAG_BLOCKS = 100;

interface SampleBlock {
  number: bigint;
  hash: string;
  timestamp: bigint;
  baseFeePerGas: bigint | null;
  gasLimit: bigint;
  gasUsed: bigint;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(process.env.ADIRI_LIVE !== "1")("adiri read-only", () => {
  const mode = process.env.ADIRI_LIVE === "1" ? currentMode() : "real";
  const rpcUrl = rpcUrlFor(mode);
  const client: PublicClient = createReadClient(mode);
  const recorder = createRecorder({ mode, suite: "read", chainId: ADIRI.chainId, rpcUrl });
  const conditionsBase = `public RPC ${rpcUrl}, not our own observer node, at most ${RATE_LIMIT_PER_SECOND} requests per second`;
  let latest = 0n;
  let blocks: SampleBlock[] = [];
  let anyFailed = false;

  beforeAll(async () => {
    recorder.setClientVersion(await client.request({ method: "web3_clientVersion" }));
    latest = await client.getBlockNumber();
    const numbers = Array.from({ length: SAMPLE_BLOCKS }, (_, i) => latest - BigInt(SAMPLE_BLOCKS - 1 - i));
    blocks = await Promise.all(numbers.map((blockNumber) => client.getBlock({ blockNumber })));
  });

  afterEach((ctx) => {
    if (ctx.task.result?.state === "fail") anyFailed = true;
  });

  afterAll(() => {
    if (!anyFailed) recorder.flush();
  });

  it("chain ID equals the preset, client version is non-empty, and the explorer answers", async () => {
    const chainId = await client.getChainId();
    expect(chainId).toBe(ADIRI.chainId);
    const version = await client.request({ method: "web3_clientVersion" });
    expect(version.length).toBeGreaterThan(0);
    recorder.record({
      id: "chain.identity",
      label: "Chain ID and client version",
      value: `${chainId}; ${version}`,
      unit: "text",
      sampleSize: 1,
      method: "eth_chainId and web3_clientVersion",
      conditions: conditionsBase,
    });

    const root = explorerRoot(ADIRI);
    const sampleNumber = latest - BigInt(EXPLORER_LAG_BLOCKS);
    const rootStatus = (await fetch(root, { signal: AbortSignal.timeout(20_000) })).status;
    const blockStatus = (await fetch(`${root}/block/${sampleNumber}`, { signal: AbortSignal.timeout(20_000) })).status;
    expect(rootStatus).toBe(200);
    expect(blockStatus).toBe(200);
    recorder.record({
      id: "chain.explorer",
      label: "Explorer root and block page HTTP status",
      value: `${rootStatus}; ${blockStatus}`,
      unit: "HTTP status",
      sampleSize: 2,
      method: `GET ${root} and GET ${root}/block/<latest - ${EXPLORER_LAG_BLOCKS}>`,
      conditions: `block ${sampleNumber}; ${conditionsBase}`,
    });
  });

  it("blocks advance between two reads", async () => {
    const before = await client.getBlockNumber();
    const started = Date.now();
    let after = before;
    await sleep(ADVANCE_WAIT_MS);
    while (Date.now() - started < ADVANCE_MAX_WAIT_MS) {
      after = await client.getBlockNumber();
      if (after > before) break;
      await sleep(2_000);
    }
    // Adiri produces a block only when transactions arrive (measured 2026-12-20: gaps of 12 to 80+ seconds), so on an idle
    // testnet no new block may appear within the window. The fallback proves liveness from the sampled history instead.
    expect(after).toBeGreaterThanOrEqual(before);
    const stamps = blocks.map((b) => b.timestamp);
    const monotonic = stamps.every((t, i) => i === 0 || t >= (stamps[i - 1] as bigint));
    const history = (stamps[stamps.length - 1] as bigint) - (stamps[0] as bigint);
    if (after === before) {
      expect(monotonic).toBe(true);
      expect(history).toBeGreaterThan(0n);
    }
    recorder.record({
      id: "chain.advance",
      label: after > before ? "Blocks produced between two reads" : "No new block in the window (blocks are produced only when transactions arrive)",
      value: (after - before).toString(),
      unit: "blocks",
      sampleSize: 2,
      method: `eth_blockNumber polled for up to ${ADVANCE_MAX_WAIT_MS / 1000} seconds; on no change the sampled history must have rising timestamps (${history} seconds across ${blocks.length} blocks)`,
      conditions: `${((Date.now() - started) / 1000).toFixed(1)} seconds apart; ${conditionsBase}`,
    });
  });

  it("base fee is above zero on every sampled block", () => {
    const fees = blocks.map((b) => b.baseFeePerGas);
    expect(fees.every((f) => f !== null && f > 0n)).toBe(true);
    const values = (fees as bigint[]).map((f) => f);
    const min = values.reduce((a, b) => (b < a ? b : a));
    const max = values.reduce((a, b) => (b > a ? b : a));
    recorder.record({
      id: "fee.baseFee",
      label: "Base fee per gas, minimum over the sample",
      value: min,
      unit: "wei",
      sampleSize: blocks.length,
      method: "eth_getBlockByNumber baseFeePerGas on each block",
      conditions: `latest ${SAMPLE_BLOCKS} blocks up to ${latest}; ${conditionsBase}`,
    });
    recorder.record({
      id: "fee.baseFeeMax",
      label: `Base fee per gas, maximum over the sample (changed: ${min === max ? "no" : "yes"})`,
      value: max,
      unit: "wei",
      sampleSize: blocks.length,
      method: "eth_getBlockByNumber baseFeePerGas on each block",
      conditions: `latest ${SAMPLE_BLOCKS} blocks up to ${latest}; ${conditionsBase}`,
    });
  });

  it("block interval over the sample", () => {
    const stats = blockIntervalStats(blocks.map((b) => Number(b.timestamp)));
    expect(stats.meanSecondsPerBlock).toBeGreaterThan(0);
    const conditions = `${stats.intervals} intervals covering ${stats.spanSeconds} seconds, blocks ${blocks[0]?.number} to ${latest}; timestamps have one-second resolution; ${conditionsBase}`;
    recorder.record({
      id: "blocks.interval",
      label: "Mean seconds per block",
      value: stats.meanSecondsPerBlock.toFixed(4),
      unit: "seconds",
      sampleSize: stats.intervals,
      method: "(last timestamp - first timestamp) / number of intervals",
      conditions,
    });
    const d = stats.differences;
    recorder.record({
      id: "blocks.intervalSpread",
      label: "Per-block timestamp differences: min, median, p95, max, standard deviation",
      value: `${d.min}; ${d.median}; ${d.p95}; ${d.max}; ${d.stdDev.toFixed(3)}`,
      unit: "seconds (integers)",
      sampleSize: stats.intervals,
      method: "difference of consecutive block timestamps, summarised",
      conditions,
    });
  });

  it("gas limit and gas used ratio per block", () => {
    const limits = blocks.map((b) => Number(b.gasLimit));
    const ratios = blocks.map((b) => Number(b.gasUsed) / Number(b.gasLimit));
    const limit = summarize(limits);
    expect(limit.min).toBeGreaterThan(0);
    const conditions = `latest ${SAMPLE_BLOCKS} blocks up to ${latest}; ${conditionsBase}`;
    recorder.record({
      id: "blocks.gasLimit",
      label: "Gas limit per block (minimum; maximum equal if the same)",
      value: `${limit.min}; ${limit.max}`,
      unit: "gas",
      sampleSize: blocks.length,
      method: "eth_getBlockByNumber gasLimit",
      conditions,
    });
    recorder.record({
      id: "blocks.gasUsedRatio",
      label: "Mean gas used divided by gas limit",
      value: summarize(ratios).mean.toFixed(6),
      unit: "ratio",
      sampleSize: blocks.length,
      method: "mean of gasUsed / gasLimit per block",
      conditions,
    });
  });

  it("safe and finalized tags lag latest, and recent block hashes stay put", async () => {
    for (const tag of ["safe", "finalized"] as const) {
      try {
        const [tagged, newest] = await Promise.all([client.getBlock({ blockTag: tag }), client.getBlock({ blockTag: "latest" })]);
        const lag = newest.number - tagged.number;
        recorder.feature(`tag.${tag}`, "present");
        recorder.record({
          id: `finality.${tag}`,
          label: `Lag of the ${tag} block behind latest`,
          value: lag,
          unit: "blocks",
          sampleSize: 1,
          method: `eth_getBlockByNumber ${tag} against latest read at the same moment`,
          conditions: `${tag} block ${tagged.number}, latest ${newest.number}; ${conditionsBase}`,
        });
      } catch (error) {
        recorder.feature(`tag.${tag}`, "unsupported");
        recorder.record({
          id: `finality.${tag}`,
          label: `The ${tag} block tag`,
          value: "unsupported",
          unit: "text",
          sampleSize: 1,
          method: `eth_getBlockByNumber ${tag}`,
          conditions: `the RPC refused the tag: ${error instanceof Error ? error.message.split("\n")[0] : "error"}; ${conditionsBase}`,
        });
      }
    }

    const recent = blocks.slice(-HASH_RECHECK_BLOCKS);
    await sleep(HASH_RECHECK_DELAY_MS);
    const again = await Promise.all(recent.map((b) => client.getBlock({ blockNumber: b.number })));
    expect(again.map((b) => b.hash)).toEqual(recent.map((b) => b.hash));
    recorder.record({
      id: "finality.hashStability",
      label: "Block hashes unchanged after re-reading",
      value: "unchanged",
      unit: "text",
      sampleSize: recent.length,
      method: "hashes of the newest sampled blocks read again after the delay",
      conditions: `${HASH_RECHECK_DELAY_MS / 1000} seconds later; blocks ${recent[0]?.number} to ${recent[recent.length - 1]?.number}; ${conditionsBase}`,
    });
  });

  it("opcode probes: PUSH0, MCOPY, TSTORE and TLOAD are present", async () => {
    for (const probe of OPCODE_PROBES) {
      let outcome: "present" | "absent" = "absent";
      try {
        const result = await client.call({ data: probe.initcode });
        if (result.data === probe.expected) outcome = "present";
      } catch {
        outcome = "absent";
      }
      recorder.feature(probe.feature, outcome);
      expect(outcome, probe.feature).toBe("present");
    }
    recorder.record({
      id: "features.opcodes",
      label: "Opcode probes (PUSH0, MCOPY, TSTORE/TLOAD) returned the expected value",
      value: "present",
      unit: "text",
      sampleSize: OPCODE_PROBES.length,
      method: "eth_call with creation code and no to; the result must equal 42",
      conditions: conditionsBase,
    });
  });

  it("precompile probes compare against a known answer", async () => {
    const probes = await buildPrecompileProbes();
    const outcomes: string[] = [];
    for (const probe of probes) {
      let outcome: "present" | "absent" = "absent";
      try {
        const result = await client.call({ to: probe.to, data: probe.data });
        if (result.data?.toLowerCase() === probe.expected.toLowerCase()) outcome = "present";
      } catch {
        outcome = "absent";
      }
      recorder.feature(probe.feature, outcome);
      outcomes.push(`${probe.feature.replace("precompile.", "")}=${outcome}`);
    }
    expect(recorder.features()["precompile.ecrecover"]).toBe("present");
    recorder.record({
      id: "features.precompiles",
      label: "Precompile probes (ecrecover, sha256, modexp, BN254 add, mul, pairing, blake2f, P256VERIFY)",
      value: outcomes.join(", "),
      unit: "text",
      sampleSize: probes.length,
      method: "eth_call to the precompile address; present only if the output equals a known answer",
      conditions: conditionsBase,
    });
  });

  it("code probes: CREATE2 deployer, Multicall3, EntryPoint v0.6 and v0.7", async () => {
    const targets = [
      ["code.create2Deployer", CREATE2_DEPLOYER],
      ["code.multicall3", MULTICALL3],
      ["code.entryPointV06", ENTRY_POINT_V06],
      ["code.entryPointV07", ENTRY_POINT_V07],
    ] as const;
    const outcomes: string[] = [];
    for (const [feature, address] of targets) {
      const code = await client.getCode({ address });
      const outcome = code !== undefined && code !== "0x" ? "present" : "absent";
      recorder.feature(feature, outcome);
      outcomes.push(`${feature.replace("code.", "")}=${outcome}`);
    }
    expect(recorder.features()["code.create2Deployer"]).toBe("present");
    recorder.record({
      id: "features.code",
      label: "Contract code at the canonical addresses",
      value: outcomes.join(", "),
      unit: "text",
      sampleSize: targets.length,
      method: "eth_getCode at the canonical address",
      conditions: conditionsBase,
    });
  });

  it("observed features match the pinned list", () => {
    const observed = recorder.features();
    if (process.env.ADIRI_PIN === "1") {
      writePinned(observed);
      return;
    }
    const pinned = readPinned();
    if (pinned === undefined) {
      throw new Error("adiri/expected/features.json does not exist: review the observed feature list, then run npm run adiri:read -- --pin");
    }
    expect(diffFeatures(observed, pinned)).toEqual([]);
  });
});
