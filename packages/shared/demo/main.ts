import { parseEther } from "viem";
import { loadTelcoinNetwork } from "../src/config.js";
import { ADIRI_FAUCET_URL } from "../src/presets.js";
import { discoverWallets, metaMaskDeepLink, type DiscoveredWallet } from "../src/wallet/discoverWallets.js";
import { connectTelcoinWallet } from "../src/wallet/ensureTelcoinNetwork.js";
import { sendTestnetTel } from "../src/wallet/sendTestnetTel.js";

// Dev-only demo: `npx vite demo` from packages/shared, pick a network, then click the button.
const button = document.getElementById("add") as HTMLButtonElement;
const picker = document.getElementById("wallet") as HTMLSelectElement;
const networkPicker = document.getElementById("network") as HTMLSelectElement;
// Option labels come from the presets, so no chain ID is typed in the demo.
for (const id of ["mainnet", "adiri"]) {
  const preset = loadTelcoinNetwork({ TELCOIN_NETWORK: id });
  networkPicker.add(new Option(`${preset.chainName} (chain ${preset.chainId})`, id));
}
const log = document.getElementById("log") as HTMLDivElement;

const sendButton = document.getElementById("send") as HTMLButtonElement;
const toInput = document.getElementById("to") as HTMLInputElement;
const amountInput = document.getElementById("amount") as HTMLInputElement;
(document.getElementById("faucet") as HTMLAnchorElement).href = ADIRI_FAUCET_URL;

const show = (line: string) => {
  log.textContent = `${log.textContent ?? ""}${line}\n`;
};

const wallets: DiscoveredWallet[] = await discoverWallets(window);
if (wallets.length === 0) {
  button.disabled = true;
  sendButton.disabled = true;
  const isPhone = /Android|iPhone|iPad/i.test(navigator.userAgent);
  show(isPhone ? `No wallet in this browser. Open in MetaMask: ${metaMaskDeepLink(location.href)}` : "No wallet found. Install MetaMask, then reload.");
}
for (const [i, w] of wallets.entries()) picker.add(new Option(w.info.name, String(i), i === 0, i === 0));
picker.hidden = wallets.length < 2;

button.addEventListener("click", async () => {
  const wallet = wallets[Number(picker.value)];
  if (!wallet) return;
  const network = loadTelcoinNetwork({ TELCOIN_NETWORK: networkPicker.value });
  button.disabled = true;
  show(`Connecting ${wallet.info.name}, then switching to chain ${network.chainId} (${network.chainName})...`);
  try {
    const { account, network: outcome } = await connectTelcoinWallet(wallet.provider, network);
    const chainId = await wallet.provider.request({ method: "eth_chainId" });
    show(`Connected ${account}. Network: ${outcome}. Wallet is now on chain ${parseInt(chainId, 16)}.`);
  } catch (err) {
    show(`Error: ${err instanceof Error ? `${err.name}: ${err.message}` : JSON.stringify(err)}`);
  } finally {
    button.disabled = false;
  }
});

sendButton.addEventListener("click", async () => {
  const wallet = wallets[Number(picker.value)];
  if (!wallet) return;
  const network = loadTelcoinNetwork({ TELCOIN_NETWORK: "adiri" });
  sendButton.disabled = true;
  try {
    const amountWei = parseEther(amountInput.value.trim());
    show(`Connecting ${wallet.info.name} and switching to ${network.chainName}...`);
    await connectTelcoinWallet(wallet.provider, network);
    const hash = await sendTestnetTel(wallet.provider, network, { to: toInput.value.trim(), amountWei });
    const explorer = network.blockExplorerUrls?.[0];
    show(`Sent ${amountInput.value.trim()} TEL. Transaction ${hash}${explorer ? `\n${explorer}/tx/${hash}` : ""}`);
  } catch (err) {
    show(`Error: ${err instanceof Error ? `${err.name}: ${err.message}` : JSON.stringify(err)}`);
  } finally {
    sendButton.disabled = false;
  }
});
