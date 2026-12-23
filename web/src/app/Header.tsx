"use client";

import type { MyAccount } from "@telcoinpoker/shared";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PlayerName } from "../components/PlayerName";
import { BrandLockup } from "./BrandMark";
import styles from "./Header.module.css";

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
        </nav>
        <div className={styles.account}>
          {me?.profile ? (
            <Link href="/account" className={styles.link} aria-current={current("/account")} data-testid="header-account">
              <PlayerName username={me.profile.username} country={me.profile.country} bot={me.profile.bot} />
            </Link>
          ) : me ? (
            <Link href="/welcome" className={styles.link} aria-current={current("/welcome")}>
              Finish setup
            </Link>
          ) : (
            <Link href="/login" className="btn" aria-current={current("/login")} data-testid="header-sign-in">
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
