import { Tabs } from "../Tabs";

const PAGES = [
  { label: "Account", href: "/account" },
  { label: "My hands", href: "/account/hands" },
] as const;

/** The two pages of a signed-in player's account. */
export function AccountTabs({ current }: { current: (typeof PAGES)[number]["href"] }) {
  return <Tabs label="Account pages" items={PAGES.map((page) => ({ ...page, active: page.href === current }))} />;
}
