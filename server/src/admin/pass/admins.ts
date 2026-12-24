// The Admins page: who holds a pass, and the two confirm pages that hand a prepared call to the person's own wallet. The
// dashboard holds no key for the contract and sends nothing: only the issuer's wallet is accepted by the chain.
import { adminPassAbi } from "@telcoinpoker/shared";
import type { FastifyReply } from "fastify";
import { encodeFunctionData, type Address } from "viem";
import { z } from "zod";
import type { AdminContext, PageModule } from "../context";
import { html, type Html } from "../html";
import { grid, link, NAV, shell } from "../layout";

const PATH = "/admin/admins";
const wallet = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((a) => a.toLowerCase())
  .refine((a) => !/^0x0{40}$/.test(a));

type Pass = NonNullable<AdminContext["adminPass"]>;

const send = (reply: FastifyReply, title: string, body: Html): FastifyReply => reply.type("text/html; charset=utf-8").send(shell({ title, active: "admins", nav: NAV, body }));
const read = <T>(answer: Promise<T>): Promise<T | null> => answer.catch(() => null);

async function listPage(pass: Pass, you: string): Promise<Html> {
  const [holders, issuer] = await Promise.all([read(pass.reader.holders()), read(pass.reader.issuer())]);
  const rows = (holders ?? []).map(
    ({ address, id }) => html`<tr><th>${id.toString()}</th><td class="mono">${address}</td><td>${address === issuer && "issuer "}${address === you && "you"}</td><td>${link(`${PATH}/revoke?holder=${address}`, "Revoke")}</td></tr>`,
  );
  return html`<h1>Admins</h1>
<p>A wallet that holds an admin pass can sign in to this dashboard. Every holder has all of it.</p>
${(holders === null || issuer === null) && html`<p class="note bad">The chain cannot be read right now, so this page cannot show the passes. Reload it in a moment.</p>`}
<p class="long">Issuer: <span class="mono">${issuer ?? "unknown"}</span>. Only this wallet can issue and revoke.</p>
<section>${grid(html`<th>Pass</th><th>Wallet</th><th>Note</th><th></th>`, rows, 4, holders === null ? "Not read." : "Nobody holds a pass.")}</section>
<section><h2>Issue a pass</h2>
<form class="action" method="get" action="${PATH}/issue"><label>Wallet address<input name="to" required pattern="0x[0-9a-fA-F]{40}" maxlength="42" autocomplete="off" spellcheck="false"></label><button>Continue</button></form>
</section>`;
}

/** The page that says what will happen, with the call for the person's wallet in the button's attributes. */
async function confirmPage(pass: Pass, functionName: "issue" | "revoke", who: string, you: string): Promise<Html> {
  const issuer = await read(pass.reader.issuer());
  const { network } = pass;
  const data = encodeFunctionData({ abi: adminPassAbi, functionName, args: [who as Address] });
  const issuing = functionName === "issue";
  return html`<h1>${issuing ? "Issue a pass" : "Revoke a pass"}</h1>
<p class="long">${issuing ? "This gives an admin pass to the wallet " : "This burns the admin pass of the wallet "}<span class="mono">${who}</span>.</p>
<p>${issuing
    ? "Whoever holds that wallet can then sign in to this dashboard and do everything on it."
    : "That wallet can then no longer sign in. It is out of the dashboard within 30 seconds of the transaction being mined."}</p>
${!issuing && who === you && html`<p class="note warn">This is your own pass.</p>`}
<p class="long">Only the issuer's wallet can do this${issuer !== null && html`: <span class="mono">${issuer}</span>`}. It is a transaction on ${network.chainName}, sent by your own wallet, which pays its gas. The dashboard sends nothing.</p>
<p><button type="button" id="send" data-to="${pass.address}" data-data="${data}" data-issuer="${issuer ?? ""}" data-chain-id="${network.chainId}" data-chain-name="${network.chainName}" data-rpc="${network.rpcUrls[0] ?? ""}" data-explorer="${network.blockExplorerUrls?.[0] ?? ""}" data-currency="${network.nativeCurrency.name}" data-symbol="${network.nativeCurrency.symbol}" data-decimals="${network.nativeCurrency.decimals}">${issuing ? "Issue the pass in your wallet" : "Revoke the pass in your wallet"}</button></p>
<div id="wallets" class="choices"></div>
<p id="status" role="status" class="long"></p>
<p><a class="tap" href="${PATH}">Back to the list</a></p>
<script src="/admin/login.js" defer></script>`;
}

export const adminsPage: PageModule = (app, ctx) => {
  const pass = ctx.adminPass;
  if (pass === undefined) return;
  app.get(PATH, async (req, reply) => send(reply, "Admins", await listPage(pass, ctx.operator(req))));
  for (const [functionName, field] of [["issue", "to"], ["revoke", "holder"]] as const) {
    app.get(`${PATH}/${functionName}`, async (req, reply) => {
      const who = wallet.safeParse((req.query as Record<string, unknown>)[field]);
      if (!who.success) return reply.code(400).type("text/plain").send("Not a wallet address.");
      return send(reply, "Admins", await confirmPage(pass, functionName, who.data, ctx.operator(req)));
    });
  }
};
