// A real claim on a local anvil moves TEL from the faucet key to the signed-in wallet. Skipped unless ANVIL=1.
import type { ApiResponse, FaucetClaimView } from "@telcoinpoker/shared";
import { parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config";
import { buildApp } from "../../src/http/app";
import { authRepo } from "../../src/repos/auth";
import { freshDb, TEST_ORIGIN } from "../helpers";
import { startAnvil, type Anvil } from "./chain";

const RUN = process.env.ANVIL === "1";
const CLAIM = parseEther("0.005");

const cleanup: { anvil?: Anvil; app?: Awaited<ReturnType<typeof buildApp>> } = {};
afterAll(async () => {
  await cleanup.app?.close();
  cleanup.anvil?.stop();
});

describe.skipIf(!RUN)("test-TEL claim on a local anvil", () => {
  it("moves the amount to the signed-in wallet, twice in a row for two accounts", async () => {
    const anvil = (cleanup.anvil = await startAnvil());
    const key = generatePrivateKey();
    const faucet = privateKeyToAccount(key).address;
    await anvil.fund(faucet, parseEther("1"));
    const db = await freshDb();
    const config = loadConfig({
      DATABASE_URL: "pglite:memory",
      WEB_ORIGIN: TEST_ORIGIN,
      TELCOIN_NETWORK: "adiri",
      TABLE_RPC_URL: anvil.url,
      FAUCET_PRIVATE_KEY: key,
    });
    const app = (cleanup.app = await buildApp({ config, db }));

    for (let i = 0; i < 2; i++) {
      const player = privateKeyToAccount(generatePrivateKey()).address;
      const cookie = `tp_session=${await authRepo(db).createSession(player)}`;
      const res = await app.inject({ method: "POST", url: "/api/faucet/claim", headers: { origin: TEST_ORIGIN, cookie } });
      const body = res.json() as ApiResponse<FaucetClaimView>;
      if (!body.success) throw new Error(body.error.message);
      expect(await anvil.publicClient.getBalance({ address: player })).toBe(CLAIM);
      const receipt = await anvil.publicClient.getTransactionReceipt({ hash: body.data.txHash });
      expect([receipt.status, receipt.from.toLowerCase()]).toEqual(["success", faucet.toLowerCase()]);
    }
    const ready = (await app.inject({ method: "GET", url: "/readyz" })).json() as Record<string, unknown>;
    expect(ready.faucetAddress).toBe(faucet);
    expect(BigInt(ready.faucetBalanceWei as string)).toBeLessThan(parseEther("1") - CLAIM * 2n);
  }, 60_000);
});
