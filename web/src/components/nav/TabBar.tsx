"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./TabBar.module.css";

const TABS = [
  {
    href: "/#tables",
    label: "Tables",
    icon: (
      <>
        <ellipse cx="12" cy="12" rx="10" ry="6.5" />
        <ellipse cx="12" cy="12" rx="5" ry="2.5" />
      </>
    ),
  },
  {
    href: "/practice",
    label: "Practice",
    icon: (
      <>
        <rect x="4" y="5" width="11" height="15" rx="2" />
        <path d="M15 6l3.5 1a2 2 0 0 1 1.4 2.5L17.5 18" />
      </>
    ),
  },
  { href: "/leaderboard", label: "Leaderboard", icon: <path d="M6 20v-7M12 20V4M18 20v-10" /> },
  {
    href: "/account",
    label: "Account",
    icon: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
      </>
    ),
  },
];

/** The phone's bottom bar with the site's four main pages. The stylesheet shows it at the width where the header drops its links. */
export function TabBar() {
  const path = usePathname();
  // The account's sub-pages belong to its tab; every other tab is current on its own page only.
  const isCurrent = (href: string): boolean => path === (href.split("#")[0] || "/") || (href === "/account" && !!path?.startsWith("/account/"));
  return (
    <nav className={styles.bar} aria-label="Tabs" data-tab-bar>
      {TABS.map(({ href, label, icon }) => (
        <Link key={href} href={href} className={styles.tab} aria-current={isCurrent(href) ? "page" : undefined}>
          <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
            {icon}
          </svg>
          {label}
        </Link>
      ))}
    </nav>
  );
}
