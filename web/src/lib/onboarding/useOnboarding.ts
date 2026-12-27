"use client";

import { ensureTelcoinNetwork, type FaucetDirectView, type LobbyTableView, type MyAccount, type TelcoinNetwork } from "@telcoinpoker/shared";
import type { EIP1193Provider } from "viem";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadBalances, type Balances } from "../lobby/load";
import { hasSeatFor, mySeat } from "../lobby/tables";
import { walletChainId } from "../table/chain";
import { watchWalletEvents } from "../table/pickProvider";
import { canReachWalletApp, isRemoteProvider } from "../remoteWallet";
import { isUserRejection, resolveWallet, type Eip1193Provider } from "../wallet";
import { neededWei, stepStates, type NetworkFact, type StepId, type StepState, type WalletFact } from "./steps";
import { useFaucet, type Faucet } from "./useFaucet";
import { isRequestPending, useSilentWallet, WALLET_PENDING_TEXT } from "../walletWait";

const CHAIN_MS = 4_000;
const BALANCES_MS = 15_000;

export interface Onboarding {
  states: Record<StepId, StepState>;
  wallet: WalletFact;
  network: NetworkFact;
  /** Why the wallet did not take the network, or null. */
  networkError: string | null;
  addNetwork: () => Promise<void>;
  /** The wallet has not answered the network request yet. */
  networkWaiting: boolean;
  /** It has not answered for long enough that the player should look in the wallet app. */
  networkSilent: boolean;
  balances: Balances | null;
  /** The first read of the balances is still on its way. */
  balancesPending: boolean;
  /** What the server offers this account; the same as in `claiming`. */
  faucet: FaucetDirectView | null;
  /** The free claim, shared by every place that shows it. */
  claiming: Faucet;
  /** The account the wallet has active, or null when it does not say (locked, or not connected to this site). */
  walletAccount: string | null;
  /** The seated table's id, or null. */
  seatedAt: number | null;
  /** The player does not sit at the table of `seatedAt`: a seat there is only held for them. */
  seatHeld: boolean;
  /** False while a fact about a signed-in player is still on its way. */
  settled: boolean;
}

function useWalletChain(network: TelcoinNetwork) {
  const [provider, setProvider] = useState<Eip1193Provider | null>(null);
  const [wallet, setWallet] = useState<WalletFact>({ kind: "checking" });
  const [chain, setChain] = useState<NetworkFact>("unknown");
  const [error, setError] = useState<string | null>(null);
  // A wallet that does not say its chain still counts as asked, so the steps do not wait for it forever.
  const [chainRead, setChainRead] = useState(false);
  const [account, setAccount] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void resolveWallet().then((found) => {
      if (!live) return;
      setProvider(() => found.provider);
      const name = found.wallets.find((w) => w.provider === found.provider)?.info.name ?? null;
      const app = found.provider ? isRemoteProvider(found.provider) : canReachWalletApp();
      setWallet(found.provider ? { kind: "found", name, app } : { kind: "none", app });
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!provider) return;
    let live = true;
    const read = (): void => {
      walletChainId(provider)
        .then((id) => {
          if (!live) return;
          setChainRead(true);
          if (id === network.chainId) {
            setChain("on");
            setError(null);
          } else setChain((was) => (was === "refused" ? was : "off"));
        })
        .catch(() => {
          if (!live) return;
          setChainRead(true);
          setChain((was) => (was === "refused" ? was : "unknown"));
        });
      // Asks for no permission: a wallet that is not connected answers with an empty list.
      provider
        .request({ method: "eth_accounts" })
        .then((list) => live && setAccount(Array.isArray(list) && typeof list[0] === "string" ? list[0] : null))
        .catch(() => live && setAccount(null));
    };
    read();
    const timer = setInterval(read, CHAIN_MS);
    const unwatch = watchWalletEvents(provider, read);
    return () => {
      live = false;
      clearInterval(timer);
      unwatch();
    };
  }, [provider, network.chainId]);

  const [request, setRequest] = useState(0);
  const requests = useRef(0);
  // Both places that offer the button share this: a second request while one is open is what makes a wallet answer "already pending".
  const asking = useRef(false);
  const silent = useSilentWallet(request);

  const addNetwork = useCallback(async (): Promise<void> => {
    if (!provider || asking.current) return;
    asking.current = true;
    setError(null);
    try {
      // MetaMask refuses a network switch from a site that is not connected yet, so connect first.
      setRequest(++requests.current);
      await provider.request({ method: "eth_requestAccounts" });
      setRequest(++requests.current);
      await ensureTelcoinNetwork(provider as EIP1193Provider, network);
      setChain("on");
    } catch (cause) {
      const declined = isUserRejection(cause) || (cause as { name?: string } | null)?.name === "UserRejectedError";
      setChain("refused");
      if (isRequestPending(cause)) setError(WALLET_PENDING_TEXT);
      else setError(declined ? "You declined in your wallet. Adiri was not added." : "Your wallet could not add Adiri. Add the network in your wallet and try again.");
    } finally {
      asking.current = false;
      setRequest(0);
    }
  }, [provider, network]);

  return { wallet, chain, chainRead, account, error, addNetwork, waiting: request !== 0, silent };
}

/** `undefined` while the first read runs, null when it failed: an old balance is never shown as current. */
function useBalances(owner: MyAccount["address"] | null): { value: Balances | null | undefined; reread: () => void } {
  const [value, setValue] = useState<{ owner: string; balances: Balances | null } | undefined>(undefined);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (owner === null) return setValue(undefined);
    let live = true;
    const read = (): void => {
      loadBalances(owner)
        .then((b) => live && setValue({ owner, balances: b }))
        .catch(() => live && setValue({ owner, balances: null }));
    };
    read();
    const timer = setInterval(read, BALANCES_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [owner, round]);
  const reread = useCallback(() => setRound((n) => n + 1), []);
  return { value: owner === null ? null : value?.owner === owner ? value.balances : undefined, reread };
}

export function useOnboarding(network: TelcoinNetwork, me: MyAccount | null, tables: readonly LobbyTableView[], onClaimed?: () => void): Onboarding {
  const { wallet, chain, chainRead, account, error, addNetwork, waiting, silent } = useWalletChain(network);
  // With no table listed there is no buy-in to measure a balance against.
  const balances = useBalances(tables.length > 0 ? (me?.address ?? null) : null);
  const afterClaim = (): void => {
    balances.reread();
    onClaimed?.();
  };
  const claiming = useFaucet(me?.address ?? null, { onClaimed: afterClaim });
  const { faucet } = claiming;

  const username = me?.profile?.username ?? null;
  const seatTable = tables.find((t) => hasSeatFor(t, username)) ?? null;
  const seatedAt = seatTable?.id ?? null;
  const seatHeld = seatTable !== null && mySeat(seatTable, username) === null;
  const states = stepStates({
    wallet,
    network: chain,
    signedIn: me !== null,
    walletWei: balances.value?.wallet ?? null,
    lobbyWei: balances.value?.lobby ?? null,
    neededWei: neededWei(tables),
    claimed: faucet !== null && faucet.claim !== null,
    claimable: faucet === null ? null : faucet.enabled && faucet.available && !faucet.failed,
    seated: seatedAt !== null && !seatHeld,
  });
  const settled = wallet.kind !== "checking" && balances.value !== undefined && (wallet.kind === "none" || chainRead) && faucet !== null;

  return { states, wallet, network: chain, networkError: error, addNetwork, networkWaiting: waiting, networkSilent: silent, balances: balances.value ?? null, balancesPending: balances.value === undefined, faucet, claiming, walletAccount: account, seatedAt, seatHeld, settled };
}
