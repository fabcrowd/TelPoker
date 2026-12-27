"use client";

import type { DiscoveredWallet, MyAccount, TableServiceConfig } from "@telcoinpoker/shared";
import { ensureTelcoinNetwork } from "@telcoinpoker/shared";
import { getAddress, type Address, type EIP1193Provider, type Hex } from "viem";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiRequest } from "../api";
import { isUserRejection, isWalletReconnecting, REJECTED_MESSAGE, rememberWalletChoice, resolveWallet, signInWithWallet, walletErrorText, type Eip1193Provider } from "../wallet";
import { lobbyBalance, sessionKeyOf, walletBalance, walletChainId, type ChainContext } from "./chain";
import { watchWalletEvents } from "./pickProvider";
import { chooseReader, networkForChain, publicChain, watchPublicContracts } from "./readClient";
import { watchForWallet } from "../watchForWallet";
import { decideSessionKey, refreshStoredKey, hasFreshPendingKey, KEY_PENDING_NOTICE, type SessionKeyDecision } from "./sessionKey";
import { isRequestPending, WALLET_PENDING_TEXT } from "../walletWait";
import { accountLeft, endSession } from "../walletAccount";
import { canReachWalletApp, connectRemoteWallet, remoteWalletUsable } from "../remoteWallet";

export interface WalletSession {
  provider: Eip1193Provider | null;
  me: MyAccount | null;
  meLoaded: boolean;
  account: Address | null;
  /** True while the wallet itself is on the table's chain. Reads and table actions do not need it; wallet transactions do. */
  chainOk: boolean;
  wallet: bigint | null;
  lobby: bigint | null;
  decision: SessionKeyDecision | null;
  /** The session key's on-chain expiry, unix seconds, as last read; null before the first read. */
  keyExpiry?: bigint | null;
  /** The browser-held key, only while it is the chain's current key and not expired. */
  sessionKey: Hex | null;
  chain: ChainContext | null;
  /** True while the browser still has to ask who is signed in, so a null `me` says nothing yet. */
  meUnknown?: () => boolean;
  /** True once this browser is known to have no wallet and no way to one: none in the page, and no wallet app it can connect to. */
  walletMissing?: boolean;
  /** Reads for such a browser, from the public node: enough to play with the lobby balance. Nothing can be sent through it. */
  playChain?: ChainContext | null;
  error: string | null;
  /** The name of the table's chain from the shared preset, for messages. */
  networkName: string;
  wallets: DiscoveredWallet[];
  chooseWallet: (rdns: string) => void;
  /** `onWallet` says when the wallet is being waited for, as opposed to the server or the chain (as in signInWithWallet). */
  signIn: (onWallet?: (waiting: boolean) => void) => Promise<void>;
  /** Adds or switches the wallet to the table chain. False, with `error` set, when the wallet refused. */
  ensureChain: () => Promise<boolean>;
  switchChain: (onWallet?: (waiting: boolean) => void) => Promise<void>;
  refresh: () => Promise<void>;
}

const READ_FAILURES_BEFORE_NOTICE = 3;
const POLL_MS = 8000;

/**
 * `initialMe` is the signed-in account the server already knows, so the page never asks /api/me from the browser (no 401 in the console).
 * The exception is `initialMeKnown` false: the server could not say, so the browser asks until it has an answer.
 * `serviceDown`: the service cannot say who is signed in, so with no `me` the wallet's own connected account stands in for it. That
 * account can only send wallet transactions and read its balances; it gets no session key and no sign-in.
 */
export function useWalletSession(config: TableServiceConfig | null, initialMe: MyAccount | null = null, serviceDown = false, initialMeKnown = true): WalletSession {
  const [provider, setProvider] = useState<Eip1193Provider | null>(null);
  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  const [me, setMe] = useState<MyAccount | null>(initialMe);
  const [account, setAccount] = useState<Address | null>(null);
  const [chainOk, setChainOk] = useState(false);
  const [onPublicChain, setOnPublicChain] = useState<boolean | null>(null);
  const [wallet, setWallet] = useState<bigint | null>(null);
  const [lobby, setLobby] = useState<bigint | null>(null);
  const [decision, setDecision] = useState<SessionKeyDecision | null>(null);
  const [keyExpiry, setKeyExpiry] = useState<bigint | null>(null);
  const [sessionKey, setSessionKey] = useState<Hex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wasOnChain = useRef(false);
  // Counts the accounts left, so a read that was in flight for an earlier one writes nothing back.
  const accountGeneration = useRef(0);
  // True while the browser still has to ask who is signed in.
  const meWanted = useRef(!initialMeKnown && initialMe === null);
  const askingMe = useRef(false);

  const network = useMemo(() => (config ? networkForChain(config.chainId) : null), [config]);
  const networkName = network?.chainName ?? "the table network";

  const [searched, setSearched] = useState(false);
  const pickWallet = useCallback((): void => {
    void resolveWallet().then((found) => {
      setWallets(found.wallets);
      setProvider(found.provider);
      setSearched(true);
    });
  }, []);

  useEffect(() => pickWallet(), [pickWallet]);
  const walletMissing = searched && provider === null && !canReachWalletApp();
  // A wallet may still come into the page late.
  useEffect(() => (walletMissing ? watchForWallet(pickWallet) : undefined), [walletMissing, pickWallet]);

  const meUnknown = useCallback((): boolean => meWanted.current, []);
  const canAskMe = config !== null && !serviceDown;
  const askMe = useCallback(async (): Promise<void> => {
    if (!canAskMe || !meWanted.current || askingMe.current) return;
    askingMe.current = true;
    try {
      const { data } = await apiRequest<MyAccount>("/api/me");
      // An answer that comes after a sign-in, or after the visitor left the account, is out of date.
      if (meWanted.current) setMe(data);
      meWanted.current = false;
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "UNAUTHENTICATED") meWanted.current = false;
    } finally {
      askingMe.current = false;
    }
  }, [canAskMe]);
  useEffect(() => void askMe(), [askMe]);
  useEffect(() => {
    if (me !== null) meWanted.current = false;
  }, [me]);

  const chooseWallet = useCallback((rdns: string): void => {
    accountGeneration.current += 1;
    meWanted.current = false;
    rememberWalletChoice(rdns);
    void apiRequest<Record<string, never>>("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setMe(null);
    setAccount(null);
    setError(null);
    // What was read, and the session key, belong to the account that is being left.
    setSessionKey(null);
    setDecision(null);
    setKeyExpiry(null);
    setWallet(null);
    setLobby(null);
    pickWallet();
  }, [pickWallet]);

  const walletOnly = serviceDown && me === null;
  useEffect(() => {
    if (me === null && !walletOnly) setAccount(null);
  }, [me, walletOnly]);

  const owner = me?.address ?? (walletOnly ? account : null);
  const chain = useMemo<ChainContext | null>(() => {
    if (!provider || !config) return null;
    const reader = chooseReader(provider, chainOk, config.chainId, onPublicChain) ?? provider;
    return { provider, reader, config, owner };
  }, [provider, config, chainOk, onPublicChain, owner]);

  const playChain = useMemo<ChainContext | null>(() => {
    const reads = walletMissing && config && owner ? publicChain(config) : null;
    return reads && { ...reads, owner };
  }, [walletMissing, config, owner]);

  // A new config (the server behind this URL was replaced) means another vault: forget what was read for the old one.
  const vaultKey = config ? `${config.chainId}:${config.contracts.playerVault}` : null;
  useEffect(() => {
    setDecision(null);
    setKeyExpiry(null);
    setSessionKey(null);
    setLobby(null);
  }, [vaultKey]);

  // Does the table's public RPC hold the contracts (a real chain) or not (a local fork)? Decides which reader serves chain reads.
  // Asked per deployment, not per config object: a reload that brings the same contracts keeps the answer.
  const ledgerKey = config ? `${config.chainId}:${config.contracts.handLedger}` : null;
  useEffect(() => {
    if (!config) return;
    setOnPublicChain(null);
    return watchPublicContracts(config, setOnPublicChain);
  }, [ledgerKey]);

  const dropSession = useCallback(async (why: string): Promise<void> => {
    accountGeneration.current += 1;
    meWanted.current = false;
    setError(why);
    setAccount(null);
    setSessionKey(null);
    setDecision(null);
    setKeyExpiry(null);
    setWallet(null);
    setLobby(null);
    setMe(null);
    await endSession();
  }, []);

  const readFailures = useRef(0);
  const readFailed = useCallback((): void => {
    // One failed read is noise (the first load, a slow node): say so only after three in a row.
    readFailures.current += 1;
    if (readFailures.current >= READ_FAILURES_BEFORE_NOTICE) setError("Could not read the chain. Check your connection and try again.");
  }, []);
  const takeKey = useCallback((address: Address, on: TableServiceConfig, key: Awaited<ReturnType<typeof sessionKeyOf>>): void => {
    const stored = refreshStoredKey(localStorage, address, on.chainId, on.contracts.playerVault, key.key);
    const d = decideSessionKey({ stored, onChainKey: key.key, onChainExpiry: key.expiry, nowSeconds: Math.floor(Date.now() / 1000) });
    setDecision(d);
    setKeyExpiry(key.expiry);
    setSessionKey(d === "ready" ? stored : null);
  }, []);
  const refresh = useCallback(async (): Promise<void> => {
    if (!config || (!me && !walletOnly)) return;
    if (!provider) {
      // No wallet to ask: the signed-in address is the account, and its lobby balance and session key are public reads.
      if (!playChain || !me) return;
      const generation = accountGeneration.current;
      try {
        const [l, key] = await Promise.all([lobbyBalance(playChain, me.address), sessionKeyOf(playChain, me.address)]);
        if (generation !== accountGeneration.current) return;
        setAccount(me.address);
        setLobby(l);
        takeKey(me.address, config, key);
        readFailures.current = 0;
        setError(null);
      } catch {
        readFailed();
      }
      return;
    }
    // A reconnection empties the account list for a moment; signing the player out for it would undo what the reconnection is for.
    if (isWalletReconnecting(provider)) return;
    const generation = accountGeneration.current;
    try {
      const accounts = (await provider.request({ method: "eth_accounts" })) as string[];
      if (generation !== accountGeneration.current) return;
      const left = me ? accountLeft(me.address, accounts) : null;
      if (left !== null) {
        await dropSession(
          left === "locked"
            ? "Your wallet is locked or no longer shares an account with this site, so you were signed out. Unlock it and sign in again."
            : "Your wallet switched to a different account, so you were signed out. Sign in again with the account you want to play with.",
        );
        return;
      }
      const address = me?.address ?? (accounts[0] ? getAddress(accounts[0]) : null);
      setAccount(address);
      if (address === null) return;
      const onChain = (await walletChainId(provider)) === config.chainId;
      if (generation !== accountGeneration.current) return;
      setChainOk(onChain);
      if (!onChain && wasOnChain.current) {
        setError(`Your wallet switched to another network. Switch back to ${networkName} to add TEL, withdraw or leave from your wallet. Actions signed with your session key keep working.`);
      }
      wasOnChain.current = onChain;
      if (!chain) return;
      if (!me) {
        const [w, l] = await Promise.all([walletBalance(chain.reader, address), lobbyBalance(chain, address)]);
        if (generation !== accountGeneration.current) return;
        setWallet(w);
        setLobby(l);
        readFailures.current = 0;
        if (onChain) setError(null);
        return;
      }
      // Read together: the public reader sends the three as one request.
      const [w, l, key] = await Promise.all([walletBalance(chain.reader, me.address), lobbyBalance(chain, me.address), sessionKeyOf(chain, me.address)]);
      if (generation !== accountGeneration.current) return;
      setWallet(w);
      setLobby(l);
      takeKey(me.address, config, key);
      readFailures.current = 0;
      if (onChain) setError(null);
      // A request the chain has not shown yet: say so for the first few minutes (the notice itself expires after a few seconds).
      if (hasFreshPendingKey(localStorage, me.address, config.chainId, config.contracts.playerVault)) setError(KEY_PENDING_NOTICE);
    } catch {
      readFailed();
    }
  }, [provider, config, me, walletOnly, chain, playChain, networkName, dropSession, takeKey, readFailed]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      void refresh();
      void askMe();
    }, POLL_MS);
    // The wallet tells us at once when the owner switches account or network; the poll covers wallets that do not.
    const unwatch = provider ? watchWalletEvents(provider, () => void refresh()) : () => undefined;
    return () => {
      clearInterval(timer);
      unwatch();
    };
  }, [refresh, provider, askMe]);

  const moveToTableChain = useCallback(async (from: Eip1193Provider | null): Promise<boolean> => {
    if (!from || !config) return false;
    try {
      if (network) await ensureTelcoinNetwork(from as EIP1193Provider, network);
      else await from.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${config.chainId.toString(16)}` }] });
      setChainOk(true);
      wasOnChain.current = true;
      return true;
    } catch (cause) {
      setError(
        isRequestPending(cause)
          ? WALLET_PENDING_TEXT
          : isUserRejection(cause) || (cause as { name?: string } | null)?.name === "UserRejectedError"
            ? `You declined switching your wallet to ${networkName}. Nothing was sent. Switch the network in your wallet to continue.`
            : `Could not switch your wallet to ${networkName}. Add the network in your wallet and try again.`,
      );
      return false;
    }
  }, [config, network, networkName]);
  const ensureChain = useCallback((): Promise<boolean> => moveToTableChain(provider), [moveToTableChain, provider]);

  const switchChain = useCallback(async (onWallet?: (waiting: boolean) => void): Promise<void> => {
    // A signed-in player on a phone whose connection to the MetaMask app is gone: this control connects again.
    if (!provider && remoteWalletUsable()) {
      try {
        setProvider((await resolveWallet()).provider ?? (await connectRemoteWallet()));
      } catch (cause) {
        setError(walletErrorText(cause, "Could not connect to MetaMask. Please try again."));
      }
      return onWallet?.(false);
    }
    const switched = await ensureChain();
    onWallet?.(false);
    if (switched) await refresh();
  }, [provider, ensureChain, refresh]);

  const signIn = useCallback(async (onWallet?: (waiting: boolean) => void): Promise<void> => {
    // A press right after the page loaded comes before the search for wallets has ended: wait for its result instead of saying there is none.
    const found = provider ?? (await resolveWallet()).provider;
    if (!found) return setError("Install a wallet such as MetaMask or the Telcoin wallet");
    // A wallet that arrived after the page's first search: the reads and the table actions need it too.
    if (!provider) setProvider(found);
    try {
      // MetaMask refuses a network switch from a site that is not connected yet, so connect first.
      await found.request({ method: "eth_requestAccounts" });
    } catch (cause) {
      return setError(isRequestPending(cause) ? WALLET_PENDING_TEXT : isUserRejection(cause) ? REJECTED_MESSAGE : "Your wallet did not share an account.");
    }
    // The service cannot sign anyone in now: the connected account is enough for the exits and the withdrawals, on whichever network the wallet is.
    if (walletOnly) {
      onWallet?.(false);
      return refresh();
    }
    // An /api/me answer still on its way names the earlier account: it must not be adopted over, or during, this sign-in.
    const stillWanted = meWanted.current;
    meWanted.current = false;
    // Signing in needs no network of its own, so it does not wait for the table's settings.
    if (config && !(await moveToTableChain(found))) {
      meWanted.current = stillWanted;
      return;
    }
    try {
      setMe(await signInWithWallet(found, null, onWallet));
      setError(null);
    } catch (cause) {
      meWanted.current = stillWanted;
      setError(isRequestPending(cause) ? WALLET_PENDING_TEXT : walletErrorText(cause, "Sign-in failed. Please try again."));
    }
  }, [provider, config, moveToTableChain, walletOnly, refresh]);

  return { provider, me, meLoaded: true, meUnknown, account, chainOk, wallet, lobby, decision, keyExpiry, sessionKey, chain, walletMissing, playChain, error, networkName, wallets, chooseWallet, signIn, ensureChain, switchChain, refresh };
}
