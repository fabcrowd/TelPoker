// The admin pass against the contract itself on a local anvil: signing in, issuing and revoking by real transactions,
// and the calls that the confirm pages prepare. Skipped unless ANVIL=1.
import { adminPassAbi } from "@telcoinpoker/shared";
import { encodeFunctionData, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { afterAll, describe, expect, it } from "vitest";
import { buildAdminApp } from "../../src/admin/app";
import { adminsPage } from "../../src/admin/pass/admins";
import { connectPass } from "../../src/admin/pass/chain";
import type { Db } from "../../src/db/types";
import { freshDb } from "../helpers";
import { CHAIN_ID, deployAdminPass, startAnvil, type Anvil } from "./chain";

const RUN = process.env.ANVIL === "1";
const ORIGIN = "http://localhost:3000";

const cleanup: { anvil?: Anvil; db?: Db } = {};
afterAll(async () => {
  await cleanup.db?.close();
  cleanup.anvil?.stop();
});

describe.skipIf(!RUN)("admin pass on a local anvil", () => {
  it("lets holders in, and puts a revoked one out", { timeout: 120_000 }, async () => {
    const anvil = (cleanup.anvil = await startAnvil());
    const db = (cleanup.db = await freshDb());
    const [issuer, second, stranger] = [0, 1, 2].map(() => privateKeyToAccount(generatePrivateKey())) as [PrivateKeyAccount, PrivateKeyAccount, PrivateKeyAccount];
    for (const who of [issuer, second, stranger]) await anvil.fund(who.address);
    const pass = await deployAdminPass(anvil, issuer);
    const clock = { ahead: 0 };
    const app = buildAdminApp({
      db,
      password: "",
      serverUrl: "http://unused",
      houseBots: new Set(),
      serverStatus: async () => ({ ready: null, tables: null, claimWei: null }),
      now: () => Date.now() + clock.ahead,
      modules: [adminsPage],
      adminPass: {
        reader: connectPass(anvil.chain, anvil.url, pass),
        address: pass,
        network: { chainId: CHAIN_ID, chainName: "anvil", rpcUrls: [anvil.url], nativeCurrency: { name: "Telcoin", symbol: "TEL", decimals: 18 } },
        webOrigin: ORIGIN,
        db,
      },
    });
    const post = (url: string, fields: Record<string, string>) =>
      app.inject({ method: "POST", url, headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN }, payload: new URLSearchParams(fields).toString() });
    const signIn = async (who: PrivateKeyAccount) => {
      const { nonce, message } = (await post("/admin/login/nonce", { address: who.address })).json<{ nonce: string; message: string }>();
      return post("/admin/login", { nonce, signature: await who.signMessage({ message }) });
    };
    const cookieOf = (res: Awaited<ReturnType<typeof signIn>>): string => {
      expect(res.statusCode).toBe(200);
      return String(res.headers["set-cookie"]).split(";")[0] as string;
    };
    const view = (url: string, cookie: string) => app.inject({ url, headers: { cookie, accept: "text/html" } });
    /** The call the confirm page hands to the wallet, sent as that wallet's own transaction. */
    const sendPrepared = async (url: string, cookie: string, from: PrivateKeyAccount): Promise<string> => {
      const page = (await view(url, cookie)).body;
      const attribute = (name: string): string => new RegExp(`${name}="([^"]*)"`).exec(page)?.[1] ?? "";
      expect(attribute("data-to")).toBe(pass);
      // The gas is given, so that a call that reverts is mined and says so.
      const hash = await anvil.wallet(from).sendTransaction({ to: attribute("data-to") as Address, data: attribute("data-data") as Hex, gas: 300_000n, account: from, chain: anvil.chain });
      return (await anvil.publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 })).status;
    };
    const sessionRows = async (who: PrivateKeyAccount): Promise<number> => (await db.query("select 1 from admin_sessions where address = $1", [who.address.toLowerCase()])).length;

    const owner = cookieOf(await signIn(issuer));
    expect((await view("/admin", owner)).statusCode).toBe(200);
    const list = (await view("/admin/admins", owner)).body;
    expect(list).toContain(issuer.address.toLowerCase());
    expect(list).toContain("you");

    const refused = await signIn(stranger);
    expect([refused.statusCode, refused.body]).toEqual([403, "This wallet holds no admin pass."]);

    // A plain transaction, not from the page.
    const data = encodeFunctionData({ abi: adminPassAbi, functionName: "issue", args: [second.address] });
    const hash = await anvil.wallet(issuer).sendTransaction({ to: pass, data, account: issuer, chain: anvil.chain });
    expect((await anvil.publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 })).status).toBe("success");
    clock.ahead += 11_000; // the list of holders is kept for 10 seconds
    const other = cookieOf(await signIn(second));
    expect((await view("/admin", other)).statusCode).toBe(200);

    const revoke = `/admin/admins/revoke?holder=${second.address}`;
    expect(await sendPrepared(revoke, owner, issuer)).toBe("success");
    clock.ahead += 31_000;
    const out = await view("/admin", other);
    expect([out.statusCode, out.headers.location]).toEqual([303, "/admin/login"]);
    expect(await sessionRows(second)).toBe(0);
    expect((await view("/admin", owner)).statusCode).toBe(200);

    const issue = `/admin/admins/issue?to=${second.address}`;
    expect(await sendPrepared(issue, owner, stranger)).toBe("reverted");
    expect(await sendPrepared(issue, owner, issuer)).toBe("success");
    expect((await view("/admin/admins", owner)).body).toContain(second.address.toLowerCase());
    expect(await sendPrepared(revoke, owner, stranger)).toBe("reverted");
    expect((await view("/admin/admins", owner)).body).toContain(second.address.toLowerCase());

    // Revoked and issued again with no request in between: the pass has a new number, and the old cookie stays out.
    clock.ahead += 11_000;
    const old = cookieOf(await signIn(second));
    expect(await sendPrepared(revoke, owner, issuer)).toBe("success");
    expect(await sendPrepared(issue, owner, issuer)).toBe("success");
    clock.ahead += 31_000;
    expect((await view("/admin", old)).statusCode).toBe(303);
    expect(await sessionRows(second)).toBe(0);
    expect((await view("/admin", cookieOf(await signIn(second)))).statusCode).toBe(200);
    await app.close();
  });
});
