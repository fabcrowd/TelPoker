"use client";

import type { LobbyTableView, MyAccount } from "@telcoinpoker/shared";
import { loadTables } from "../../lib/lobby/load";
import { usePolled } from "../../lib/lobby/usePolled";
import { OnboardingScope } from "../onboarding/OnboardingScope";
import { Faq } from "./Faq";
import { SetupCheck } from "./SetupCheck";

const REFRESH_MS = 5_000;

interface HelpViewProps {
  /** Null when the server could not load the list. */
  initialTables: LobbyTableView[] | null;
  me: MyAccount | null;
  chainId: number | null;
}

/** The setup check over the common questions. The check reads the table list as the lobby does, to name a table to go to. */
export function HelpView({ initialTables, me, chainId }: HelpViewProps) {
  const { value } = usePolled<LobbyTableView[] | null>(loadTables, { initial: initialTables, intervalMs: REFRESH_MS });
  const tables = value ?? [];
  return (
    <OnboardingScope chainId={chainId} me={me} tables={tables}>
      <SetupCheck chainId={chainId} me={me} tables={tables} />
      <Faq chainId={chainId} />
    </OnboardingScope>
  );
}
