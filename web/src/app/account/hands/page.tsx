import type { MyHandView } from "@telcoinpoker/shared";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountTabs } from "../../../components/account/AccountTabs";
import { HandHistory } from "../../../components/account/HandHistory";
import { SampleDataBanner } from "../../../components/SampleDataBanner";
import { ApiError } from "../../../lib/api";
import { getTableChainId } from "../../../lib/network";
import { getMeOrThrow, serverApi } from "../../../lib/server-api";
import { networkForChain } from "../../../lib/table/readClient";
import { setDisplayChain } from "../../../lib/unit";
// The cards of a hand are drawn by the table's own card styles.
import "../../table/lamplight.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My hands" };

export default async function HandsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await getMeOrThrow();
  if (!me) redirect("/login");
  if (!me.profile) redirect("/welcome");
  const { before } = await searchParams;
  const query = typeof before === "string" ? `?before=${encodeURIComponent(before)}` : "";
  const asked = serverApi<MyHandView[]>(`/me/hands${query}`).catch((error: unknown) => {
    // A cursor the API refuses is a bad address, not a failing server: show the first page.
    if (query && error instanceof ApiError && error.status === 400) redirect("/account/hands");
    throw error;
  });
  const [hands, chainId] = await Promise.all([asked, getTableChainId()]);
  if (chainId !== null) setDisplayChain(chainId);
  const network = chainId === null ? null : networkForChain(chainId);
  return (
    <div className="stack">
      <AccountTabs current="/account/hands" />
      <h1>My hands</h1>
      <SampleDataBanner show={hands.data.some((hand) => hand.source === "seed")} />
      <HandHistory hands={hands.data} nextBefore={hands.meta?.nextBefore ?? null} explorerUrl={network?.blockExplorerUrls?.[0] ?? null} />
    </div>
  );
}
