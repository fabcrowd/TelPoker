// The browser side of the sign-in page and of the two confirm pages: it talks to the person's own wallet. Served as its
// own file, because the Content-Security-Policy allows no script in a page.
export const LOGIN_SCRIPT = `
(() => {
  const status = document.getElementById("status");
  const choices = document.getElementById("wallets");
  const announced = new Map();
  addEventListener("eip6963:announceProvider", (event) => {
    const detail = event.detail;
    if (detail && detail.info && detail.provider) announced.set(detail.info.uuid, { name: String(detail.info.name), provider: detail.provider });
  });
  dispatchEvent(new Event("eip6963:requestProvider"));

  function say(text, href, label) {
    status.textContent = text;
    if (!href) return;
    const link = document.createElement("a");
    link.href = href;
    link.textContent = label;
    link.className = "tap";
    status.append(" ", link);
  }

  function pick() {
    const found = [...announced.values()];
    if (found.length === 0 && window.ethereum) found.push({ name: "Browser wallet", provider: window.ethereum });
    if (found.length === 0) {
      say("No wallet was found in this browser.", "https://metamask.io/download/", "Install a wallet");
      return null;
    }
    if (found.length === 1) return found[0].provider;
    say("Choose a wallet.");
    return new Promise((resolve) => {
      choices.replaceChildren(...found.map((wallet) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = wallet.name;
        button.addEventListener("click", () => {
          choices.replaceChildren();
          resolve(wallet.provider);
        });
        return button;
      }));
    });
  }

  function reason(error) {
    if (error && error.code === 4001) return "You rejected the request in your wallet.";
    if (error && error.code === -32002) return "Your wallet already has a request open. Open the wallet and answer it.";
    return "It did not work: " + ((error && error.message) || "unknown error");
  }

  async function account(provider) {
    say("Waiting for your wallet.");
    const accounts = await provider.request({ method: "eth_requestAccounts" });
    if (!accounts || !accounts[0]) throw new Error("the wallet gave no account");
    return accounts[0];
  }

  async function post(url, fields) {
    const response = await fetch(url, { method: "POST", body: new URLSearchParams(fields) });
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  }

  async function signIn(provider) {
    const address = await account(provider);
    const { nonce, message } = await post("/admin/login/nonce", { address });
    say("Sign the message in your wallet.");
    const data = "0x" + Array.from(new TextEncoder().encode(message), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const signature = await provider.request({ method: "personal_sign", params: [data, address] });
    const { to } = await post("/admin/login", { nonce, signature });
    say("Signed in.");
    location.assign(to);
  }

  async function send(provider, call) {
    const from = await account(provider);
    if (call.issuer && from.toLowerCase() !== call.issuer) {
      say("Wrong account: your wallet is on " + from + ". Switch it to the issuer " + call.issuer + " and press the button again.");
      return;
    }
    const chainId = "0x" + Number(call.chainId).toString(16);
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
    } catch (error) {
      const code = (error && error.data && error.data.originalError && error.data.originalError.code) || (error && error.code);
      if (code !== 4902) throw error;
      const network = { chainId, chainName: call.chainName, rpcUrls: [call.rpc], nativeCurrency: { name: call.currency, symbol: call.symbol, decimals: Number(call.decimals) } };
      if (call.explorer) network.blockExplorerUrls = [call.explorer];
      await provider.request({ method: "wallet_addEthereumChain", params: [network] });
    }
    if (Number(await provider.request({ method: "eth_chainId" })) !== Number(call.chainId)) {
      say("Your wallet is on another network. Switch it to " + call.chainName + " and press the button again.");
      return;
    }
    say("Confirm the transaction in your wallet.");
    const hash = await provider.request({ method: "eth_sendTransaction", params: [{ from, to: call.to, data: call.data }] });
    const sent = "Sent. Transaction " + hash + ". Reload the list once it is mined.";
    if (call.explorer) say(sent, call.explorer.replace(/[/]+$/, "") + "/tx/" + encodeURIComponent(hash), "See the transaction");
    else say(sent);
  }

  const button = document.getElementById("sign-in") || document.getElementById("send");
  if (!button) return;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const provider = await pick();
      if (provider) {
        if (button.id === "sign-in") await signIn(provider);
        else await send(provider, button.dataset);
      }
    } catch (error) {
      say(reason(error));
    } finally {
      button.disabled = false;
    }
  });
})();
`;
