"use client";

import { ADIRI_PRESET_ENV, type LobbyTableView, type MyAccount, type TelcoinNetwork } from "@telcoinpoker/shared";
import { createContext, useContext, type ReactNode } from "react";
import { useOnboarding, type Onboarding } from "../../lib/onboarding/useOnboarding";
import { networkForChain } from "../../lib/table/readClient";

const ADIRI_CHAIN_ID = Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID);

/** The testnet the steps and the setup check are about, or null when the tables are known to play on another chain. */
export const onboardingNetwork = (chainId: number | null): TelcoinNetwork | null =>
  chainId === null || chainId === ADIRI_CHAIN_ID ? networkForChain(ADIRI_CHAIN_ID) : null;

export interface SharedOnboarding {
  onboarding: Onboarding;
  network: TelcoinNetwork;
}

const Scope = createContext<SharedOnboarding | null>(null);

/** Null outside a scope, and for another chain. */
export const useSharedOnboarding = (): SharedOnboarding | null => useContext(Scope);

interface ScopeProps {
  chainId: number | null;
  me: MyAccount | null;
  tables: readonly LobbyTableView[];
  onClaimed?: () => void;
  children: ReactNode;
}

/** One reading of the visitor's wallet, balances and claim for everything in it, so a claim or a network change shows everywhere at once. */
export function OnboardingScope({ chainId, children, ...facts }: ScopeProps) {
  const network = onboardingNetwork(chainId);
  return network === null ? children : <Reading {...facts} network={network}>{children}</Reading>;
}

function Reading({ me, tables, onClaimed, network, children }: Omit<ScopeProps, "chainId"> & { network: TelcoinNetwork }) {
  const onboarding = useOnboarding(network, me, tables, onClaimed);
  return <Scope.Provider value={{ onboarding, network }}>{children}</Scope.Provider>;
}
