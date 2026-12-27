import { ADIRI_PRESET_ENV, type LobbyTableView, type TableServiceConfig } from "@telcoinpoker/shared";
import type { Metadata } from "next";
import { LobbyChat } from "../components/chat/LobbyChat";
import { Landing } from "../components/landing/Landing";
import { Lobby } from "../components/lobby/Lobby";
import { ApiError } from "../lib/api";
import { tablesFrom } from "../lib/lobby/load";
import { getMe, serverApi } from "../lib/server-api";
import { PAGE_DESCRIPTIONS } from "../lib/site";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { description: PAGE_DESCRIPTIONS.home };

const ADIRI_CHAIN_ID = Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID);

/** Null when the API cannot answer: the page then keeps trying from the browser. */
async function orNull<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

export default async function LobbyPage() {
  const [me, tables, config] = await Promise.all([
    getMe(),
    orNull(tablesFrom(() => serverApi<LobbyTableView[]>("/tables"))),
    orNull(serverApi<TableServiceConfig>("/table/config")),
  ]);
  const chainId = config?.data.chainId ?? null;
  // The landing speaks of free test chips, so like the get-started steps it is not shown for another chain.
  const showLanding = me === null && (chainId === null || chainId === ADIRI_CHAIN_ID);
  return (
    <>
      {showLanding ? <Landing /> : null}
      <Lobby
        initialTables={tables}
        me={me}
        chainId={chainId}
        titleLevel={showLanding ? 2 : 1}
      />
      <LobbyChat me={me} />
    </>
  );
}
