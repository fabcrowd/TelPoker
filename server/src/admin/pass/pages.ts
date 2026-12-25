// The two pages a person who is not signed in can get. They have no navigation: there is nothing to go to yet.
import { LOCKUP } from "../assets";
import { html, render, type Html } from "../html";

const PASSWORD_PATH = "/admin?password=1";

const document = (title: string, body: Html): string =>
  render(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="/admin/style.css"><script src="/admin/login.js" defer></script></head>
<body><main class="narrow">${body}</main></body></html>`);

export const loginPage = (hasPassword: boolean): string =>
  document(
    "Sign in - TelcoinPoker admin",
    html`<h1>${LOCKUP} admin</h1>
<p>Your wallet asks you to sign a short message. It shows that the wallet is yours; it moves nothing and costs nothing. A wallet that holds an admin pass is then let in.</p>
<p><button type="button" id="sign-in">Sign in with your wallet</button></p>
<div id="wallets" class="choices"></div>
<p id="status" role="status" class="long"></p>
${hasPassword && html`<p><a class="tap" href="${PASSWORD_PATH}">Use the password instead</a></p>`}`,
  );

export const unreadablePage = (hasPassword: boolean): string =>
  document(
    "TelcoinPoker admin",
    html`<h1>${LOCKUP} admin</h1>
<p>The pass cannot be checked right now. You are still signed in; reload the page in a moment.</p>
${hasPassword && html`<p>The password still works. <a class="tap" href="${PASSWORD_PATH}">Use the password</a></p>`}`,
  );
