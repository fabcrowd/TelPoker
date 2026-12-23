"use client";

import { ensureTelcoinNetwork, type LobbyTableView, type MyAccount, type TelcoinNetwork } from "@telcoinpoker/shared";
import type { EIP1193Provider } from "viem";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadBalances, type Balances } from "../lobby/load";
import { mySeat } from "../lobby/tables";
import { walletChainId } from "../table/chain";
import { watchWalletEvents } from "../table/pickProvider";
import { isUserRejection, resolveWallet, type Eip1193Provider } from "../wallet";
import { neededWei, stepStates, type NetworkFact, type StepId, type StepState, type WalletFact } from "./steps";
import { useFaucet, type Faucet } from "./useFaucet";

const CHAIN_MS = 4_000;
const BALANCES_MS = 15_000;

export interface Onboarding extends Faucet {
  states: Record<StepId, StepState>;
  wallet: WalletFact;
  network: NetworkFact;
  /** Why the wallet did not take the network, or null. */
  networkError: string | null;
  addNetwork: () => Promise<void>;
  balances: Balances | null;
  /** The first read of the balances is still on its way. */
  balancesPending: boolean;
  /** The seated table's id, or null. */
  seatedAt: number | null;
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

  useEffect(() => {
    let live = true;
    void resolveWallet().then((found) => {
      if (!live) return;
      setProvider(() => found.provider);
      const name = found.wallets.find((w) => w.provider === found.provider)?.info.name ?? null;
      setWallet(found.provider ? { kind: "found", name } : { kind: "none" });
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

  const addNetwork = useCallback(async (): Promise<void> => {
    if (!provider) return;
    setError(null);
    try {
      // MetaMask refuses a network switch from a site that is not connected yet, so connect first.
      await provider.request({ method: "eth_requestAccounts" });
      await ensureTelcoinNetwork(provider as EIP1193Provider, network);
      setChain("on");
    } catch (cause) {
      const declined = isUserRejection(cause) || (cause as { name?: string } | null)?.name === "UserRejectedError";
      setChain("refused");
      setError(declined ? "You declined in your wallet. Adiri was not added." : "Your wallet could not add Adiri. Add the network in your wallet and try again.");
    }
  }, [provider, network]);

  return { wallet, chain, chainRead, error, addNetwork };
}

/** `undefined` while the first read runs, null when it failed: an old balance is never shown as current. */
function useBalances(owner: MyAccount["address"] | null): { value: Balances | null | undefined; reread: () => void } {
  const [value, setValue] = useState<Balances | null | undefined>(undefined);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (owner === null) return;
    let live = true;
    const read = (): void => {
      loadBalances(owner)
        .then((b) => live && setValue(b))
        .catch(() => live && setValue(null));
    };
    read();
    const timer = setInterval(read, BALANCES_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [owner, round]);
  const reread = useCallback(() => setRound((n) => n + 1), []);
  return { value: owner === null ? null : value, reread };
}

export function useOnboarding(network: TelcoinNetwork, me: MyAccount | null, tables: readonly LobbyTableView[], onClaimed?: () => void): Onboarding {
  // Held in a ref so `claimed` stays the same function: the watch for a pending claim restarts when it changes.
  const notifyRef = useRef(onClaimed);
  notifyRef.current = onClaimed;
  const { wallet, chain, chainRead, error, addNetwork } = useWalletChain(network);
  // With no table listed there is no buy-in to measure a balance against.
  const balances = useBalances(tables.length > 0 ? (me?.address ?? null) : null);
  const reread = balances.reread;
  const afterClaim = useCallback((): void => {
    reread();
    notifyRef.current?.();
  }, [reread]);
  const { faucet, claimed, reloadFaucet } = useFaucet(me?.address ?? null, { onClaimed: afterClaim });

  const username = me?.profile?.username ?? null;
  const seatedAt = tables.find((t) => mySeat(t, username) !== null)?.id ?? null;
  const states = stepStates({
    wallet,
    network: chain,
    signedIn: me !== null,
    walletWei: balances.value?.wallet ?? null,
    lobbyWei: balances.value?.lobby ?? null,
    neededWei: neededWei(tables),
    claimed: faucet !== null && faucet.claim !== null,
    claimable: faucet === null ? null : faucet.enabled && faucet.available,
    seated: seatedAt !== null,
  });
  const settled = wallet.kind !== "checking" && balances.value !== undefined && (wallet.kind === "none" || chainRead) && faucet !== null;

  return { states, wallet, network: chain, networkError: error, addNetwork, balances: balances.value ?? null, balancesPending: balances.value === undefined, faucet, claimed, reloadFaucet, seatedAt, settled };
}
