import type { MyAccount } from "@telcoinpoker/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import { unitText } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import type { SessionKeyDecision } from "../../lib/table/sessionKey";
import { keyChip } from "../../lib/table/topBarInfo";
import { CountryFlag } from "../CountryFlag";
import { BotTag } from "../BotTag";
import styles from "./Table.module.css";
import { Term } from "./Term";

/** Width from which the key chip shows its full text; below it the short form shows. Exactly one form is rendered. */
export const KEY_CHIP_WIDE_PX = 1600;
/** Below this width the bar keeps only back, name, menu and Leave table, and the drawer is a sheet (the 1100 px rules of Table.module.css). */
export const FULL_BAR_PX = 1101;

/** Whether the window matches a media query; false where the browser has no matchMedia (jsdom). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const on = (): void => setMatches(media.matches);
    on();
    media.addEventListener("change", on);
    return () => media.removeEventListener("change", on);
  }, [query]);
  return matches;
}

export function useWindowAtLeast(px: number): boolean {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.innerWidth >= px);
  useEffect(() => {
    const on = (): void => setWide(window.innerWidth >= px);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [px]);
  return wide;
}

export interface BarStatusProps {
  /** Null for a visitor; absent when the caller has no account to show. */
  me?: MyAccount | null;
  lobby: bigint | null;
  /** The session key chip: decision and on-chain expiry (unix seconds). */
  decision?: SessionKeyDecision | null;
  keyExpiry?: bigint | null;
  nowSeconds?: number;
  onRenewKey?: () => void;
  /** The page to come back to after signing in or picking a username (a path on this site). */
  returnTo?: string;
}

/** The account (same links as the site header), the session key and the lobby balance: in the top bar, or in the drawer's head on a narrow screen. */
export function BarStatus({ me, lobby, decision = null, keyExpiry = null, nowSeconds = 0, onRenewKey, returnTo }: BarStatusProps) {
  const next = returnTo === undefined ? "" : `?next=${encodeURIComponent(returnTo)}`;
  const chip = keyChip(decision, keyExpiry, nowSeconds);
  const wide = useWindowAtLeast(KEY_CHIP_WIDE_PX);
  return (
    <>
      {me === undefined ? null : me?.profile ? (
        <Link href="/account" className={styles.barAccount} aria-label={`Your account, ${me.profile.username}`} data-testid="header-account">
          <CountryFlag code={me.profile.country} />
          <span className={styles.barUser}>{me.profile.username}</span>
          {me.profile.bot ? <BotTag /> : null}
        </Link>
      ) : me ? (
        <Link href={`/welcome${next}`} className={styles.barAccount}>
          Finish setup
        </Link>
      ) : (
        <Link href={`/login${next}`} className={styles.barAccount} data-testid="header-sign-in">
          Sign in
        </Link>
      )}
      {chip ? (
        chip.tone === "renew" && onRenewKey ? (
          <button type="button" className={`${styles.keyChip} ${styles.keyChipAmber}`} onClick={onRenewKey} data-testid="key-chip" data-tone={chip.tone} title={chip.text} aria-label={chip.text}>
            {wide ? chip.text : chip.short}
          </button>
        ) : (
          <span className={`${styles.keyChip} ${chip.tone === "amber" ? styles.keyChipAmber : ""}`} data-testid="key-chip" data-tone={chip.tone} title={chip.text} aria-label={chip.text}>
            <Term id="session-key">{wide ? chip.text : chip.short}</Term>
          </span>
        )
      ) : null}
      {lobby !== null ? (
        <span className={`tp-balance ${styles.lobbyBalance}`} title="Lobby balance" data-testid="topbar-lobby-balance">
          {unitText(lobby)}{" "}
          <span className="unit">
            <Term id="lobby-balance">{unitName()} lobby</Term>
          </span>
        </span>
      ) : null}
    </>
  );
}
