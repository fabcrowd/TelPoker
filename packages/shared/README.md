# @telcoinpoker/shared

Wallet and bridge helpers: add or switch MetaMask to Telcoin Network, and bridge TEL from Ethereum, Polygon or Base through the LayerZero V2 OFT bridge.

## Usage

```ts
import { loadTelcoinConfig, discoverWallets, connectTelcoinWallet, metaMaskDeepLink } from "@telcoinpoker/shared";

const cfg = loadTelcoinConfig(import.meta.env); // throws ConfigError naming the bad key
const wallets = await discoverWallets(window); // EIP-6963: one entry per installed wallet, window.ethereum fallback
if (wallets.length === 0) location.href = metaMaskDeepLink(location.href); // phone with no wallet: open in the MetaMask app
button.onclick = () => connectTelcoinWallet(wallets[0].provider, cfg.network); // { account, network: 'already' | 'switched' | 'added' }
```

Connect first: MetaMask answers 4100 to a network switch from a site that has not connected, so `connectTelcoinWallet` calls `eth_requestAccounts` and then switches or adds. This is the same order telpets.xyz uses. Call it from a real click handler, because MetaMask rejects a connect request without a user gesture. A wallet rejection throws `UserRejectedError`, an unconnected site `WalletNotConnectedError`, and a prompt already open `WalletRequestPendingError`. `ensureTelcoinNetwork` alone switches or adds for an already connected site. A dev demo page lives in `demo/` (`npx vite demo`).

Bridge flow:

```ts
const result = await bridgeToTelcoin(
  { publicClient, walletClient, config: cfg },
  { source: "base", amountWei: "max", recipient: address, upgradeLegacy: true },
  (step, status, txHash) => ui.update(step, status, txHash),
);
await waitForArrival(telcoinClient, address, balanceBefore, result.amountSentLD, { timeoutMs: 600_000, pollMs: 5_000 });
```

`bridgeToTelcoin` throws `BridgeError` with code `MIGRATION_UNAVAILABLE` (before any transaction) when the 1:1 legacy upgrade is closed, expired or paused on the source chain; the user can still bridge TEL3 they already hold with `upgradeLegacy: false`.

`waitForArrival` detects a net native-balance rise, so other incoming transfers can satisfy it early and outgoing gas from the same account can delay it; pass `context: { guid, layerZeroScanUrl }` so `ArrivalTimeoutError` can point the user at the in-flight message.

Steps: approveLegacy, migrate, approveWrapper, quote, send. Amounts are truncated to multiples of 1e12 wei; the dust stays in the wallet. `planBridge` is the pure planner behind it.

## Config keys (see .env.example)

`TELCOIN_NETWORK=mainnet` fills every key with verified values: chain 731, `https://rpc.telcoin.network`, telscan.io, LayerZero EID 30469, and the tel-v3 mainnet contracts on Ethereum, Polygon and Base. Sources are listed in `src/presets.ts`. `TELCOIN_NETWORK=adiri` fills only the network keys (chain 2017, EID 40463). Explicit keys override a preset.

- Network: `TELCOIN_CHAIN_ID`, `TELCOIN_CHAIN_NAME`, `TELCOIN_RPC_URLS`, `TELCOIN_EXPLORER_URLS` (optional), `TELCOIN_NETWORK_EID`
- Per source chain (`ETHEREUM_`, `POLYGON_`, `BASE_`): `CHAIN_ID`, `TEL3`, `MINT_BURN_WRAPPER`, `TELCOIN_BRIDGE`, plus optional `LEGACY_TEL` and `TOKEN_MIGRATION` together

## Commands

`npm run build`, `npm run typecheck`, `npm test`. `LIVE=1 npx vitest run test/live.mainnet.test.ts` runs read-only mainnet checks (chain ID, NativeBridge code, TEL3 decimals, a real `quoteSend` from Base) and sends nothing. With `anvil --fork-url https://base-rpc.publicnode.com --port 8546` running, `FORK=1 npx vitest run test/fork.base.test.ts` runs the whole `bridgeToTelcoin` flow (legacy upgrade, approve, quote, send) against the real Base contracts on a local fork, impersonating a legacy TEL holder; nothing reaches Base.
