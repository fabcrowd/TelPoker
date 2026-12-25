"use client";

import type { MyAccount } from "@telcoinpoker/shared";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { NavMenu } from "../components/nav/NavMenu";
import { PlayerName } from "../components/PlayerName";
import { apiRequest } from "../lib/api";
import { BrandLockup } from "./BrandMark";
import styles from "./Header.module.css";

const HELP_LINKS = [
  { href: "/learn", label: "How to play" },
  { href: "/practice", label: "Practice table" },
  { href: "/help#questions", label: "Common questions" },
  { href: "/help#setup", label: "Check my setup" },
  { href: "/about", label: "How it works" },
  { href: "/terms", label: "Terms" },
];
const HELP_PAGES = ["/help", "/about", "/terms", "/learn", "/practice"];
/** The bar's two links, repeated in the Help menu of a narrow window, where the bar gives their room to the name and the button reads Menu. */
const NARROW_LINKS = [
  { href: "/", label: "Cash games", narrowOnly: true },
  { href: "/leaderboard", label: "Leaderboard", narrowOnly: true },
];
/** Both names are rendered and the stylesheet shows one, so the server's page needs no knowledge of the window. */
const HELP_LABEL = (
  <>
    <span className={styles.narrowLabel}>Menu</span>
    <span className={styles.wideLabel}>Help</span>
  </>
);

export function Header({ me }: { me: MyAccount | null }) {
  const path = usePathname();
  const current = (href: string): "page" | undefined => (path === href ? "page" : undefined);
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link href="/" className={styles.brand}>
          <BrandLockup />
        </Link>
        <nav className={styles.nav} aria-label="Main">
          <Link href="/" className={styles.link} aria-current={current("/")}>
            Cash games
          </Link>
          <Link href="/leaderboard" className={styles.link} aria-current={current("/leaderboard")}>
            Leaderboard
          </Link>
          <NavMenu label={HELP_LABEL} buttonClassName={styles.link} current={HELP_PAGES.includes(path ?? "")} currentNarrow={NARROW_LINKS.some((link) => link.href === path)} links={[...NARROW_LINKS, ...HELP_LINKS].map((link) => ({ ...link, current: path === link.href }))} />
        </nav>
        <div className={styles.account}>
          {me?.profile ? (
            <AccountMenu profile={me.profile} path={path} />
          ) : me ? (
            <Link href="/welcome" className={styles.link} aria-current={current("/welcome")}>
              Finish setup
            </Link>
          ) : (
            <Link href="/login" className="btn btn-secondary" aria-current={current("/login")} data-testid="header-sign-in">
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

function AccountMenu({ profile, path }: { profile: NonNullable<MyAccount["profile"]>; path: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const publicProfile = `/players/${profile.username}`;

  async function signOut(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await apiRequest<Record<string, never>>("/api/auth/logout", { method: "POST" });
      router.replace("/login");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out.");
      setBusy(false);
    }
  }

  return (
    <NavMenu
      label={<PlayerName username={profile.username} country={profile.country} bot={profile.bot} />}
      buttonClassName={styles.link}
      testId="header-account"
      current={path === "/account" || path === publicProfile}
      links={[
        { href: "/account", label: "Account", current: path === "/account" },
        { href: publicProfile, label: "My public profile", current: path === publicProfile },
      ]}
    >
      <button type="button" onClick={() => void signOut()} disabled={busy} data-testid="header-sign-out">
        Sign out
      </button>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </NavMenu>
  );
}
