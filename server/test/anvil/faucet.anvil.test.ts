// A real claim on a local anvil moves TEL from the faucet key to the signed-in wallet. Skipped unless ANVIL=1.
import { authorizeSessionKeyTypedData, playerVaultAbi, pokerDomain, type ApiResponse, type FaucetClaimView } from "@telcoinpoker/shared";
import { parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config";
import { SPONSOR_GAS } from "../../src/faucet/service";
import { buildApp } from "../../src/http/app";
import { authRepo } from "../../src/repos/auth";
import { freshDb, TEST_ORIGIN } from "../helpers";
import { CHAIN_ID, deploy, newRoles, startAnvil, type Anvil } from "./chain";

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

  it("pays a signed claim into the lobby balance with the session key set, and refuses one that would revert", async () => {
    const claim = parseEther("1");
    const toWallet = parseEther("0.01");
    await cleanup.app?.close();
    cleanup.anvil?.stop();
    const anvil = (cleanup.anvil = await startAnvil());
    const roles = await newRoles(anvil);
    const deployed = await deploy(anvil, roles);
    const key = generatePrivateKey();
    const faucet = privateKeyToAccount(key).address;
    await anvil.fund(faucet, parseEther("10"));
    const vault = { address: deployed.playerVault, abi: playerVaultAbi } as const;
    const operate = async (functionName: "setSponsor" | "pause", args: readonly [`0x${string}`] | readonly []): Promise<void> => {
      const hash = await anvil.wallet(roles.operator).writeContract({ ...vault, functionName, args, account: roles.operator, chain: anvil.chain } as never);
      await anvil.publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 });
    };
    await operate("setSponsor", [faucet]);
    const db = await freshDb();
    const config = loadConfig({
      DATABASE_URL: "pglite:memory",
      WEB_ORIGIN: TEST_ORIGIN,
      TELCOIN_NETWORK: "adiri",
      TABLE_RPC_URL: anvil.url,
      TABLE_IDS: "1",
      HAND_LEDGER_ADDRESS: deployed.handLedger,
      PLAYER_VAULT_ADDRESS: deployed.playerVault,
      COMPLIANCE_REGISTRY_ADDRESS: deployed.complianceRegistry,
      RELAYER_PRIVATE_KEY: roles.relayerKey,
      FAUCET_PRIVATE_KEY: key,
      FAUCET_CLAIM_WEI: claim.toString(),
    });
    const app = (cleanup.app = await buildApp({ config, db }));
    const sessionKey = privateKeyToAccount(generatePrivateKey()).address;

    const press = async (player: ReturnType<typeof privateKeyToAccount>) => {
      const now = BigInt(Math.floor(Date.now() / 1000));
      const message = { owner: player.address, key: sessionKey, expiry: now + 86_400n, nonce: 1n, deadline: now + 600n };
      const signature = await player.signTypedData(authorizeSessionKeyTypedData(pokerDomain(CHAIN_ID, deployed.playerVault), message));
      const authorization = { key: sessionKey, expiry: message.expiry.toString(), nonce: "1", deadline: message.deadline.toString(), signature };
      const cookie = `tp_session=${await authRepo(db).createSession(player.address)}`;
      const res = await app.inject({ method: "POST", url: "/api/faucet/claim", headers: { origin: TEST_ORIGIN, cookie }, payload: { authorization } });
      return { body: res.json() as ApiResponse<FaucetClaimView>, expiry: message.expiry };
    };

    // The second wallet carries code that burns all the gas of the send, the dearest way through the call.
    for (const burns of [false, true]) {
      const player = privateKeyToAccount(generatePrivateKey());
      if (burns) await anvil.publicClient.request({ method: "anvil_setCode", params: [player.address, "0x5b600056"] } as never);
      const { body, expiry } = await press(player);
      if (!body.success) throw new Error(body.error.message);
      const read = (functionName: "lobbyBalance" | "sessionKeyOf") => anvil.publicClient.readContract({ ...vault, functionName, args: [player.address] });
      expect(await read("lobbyBalance")).toBe(burns ? claim : claim - toWallet);
      expect(await read("sessionKeyOf")).toEqual([sessionKey, expiry]);
      expect(await anvil.publicClient.getBalance({ address: player.address })).toBe(burns ? 0n : toWallet);
      const receipt = await anvil.publicClient.getTransactionReceipt({ hash: body.data.txHash });
      expect([receipt.status, receipt.from.toLowerCase(), receipt.to?.toLowerCase()]).toEqual(["success", faucet.toLowerCase(), deployed.playerVault.toLowerCase()]);
      expect(await anvil.publicClient.getTransactionCount({ address: player.address })).toBe(0);
      process.stdout.write(`sponsorDeposit gas used (${burns ? "wallet part burns its gas" : "new wallet"}): ${receipt.gasUsed}\n`);
      expect(receipt.gasUsed).toBeLessThan((SPONSOR_GAS * 4n) / 5n);
    }

    await operate("pause", []);
    const { body } = await press(privateKeyToAccount(generatePrivateKey()));
    // A paused vault cannot be helped by signing again: the direct way is off.
    expect(body.success ? null : body.error.code).toBe("FAUCET_DIRECT_OFF");
    expect(await db.query("select address from faucet_claims")).toHaveLength(2);
  }, 90_000);
});
