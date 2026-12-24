import type { LobbyTableView } from "@telcoinpoker/shared";
import type { Metadata } from "next";
import styles from "../../components/faq/Faq.module.css";
import { HelpView } from "../../components/faq/HelpView";
import { ApiError } from "../../lib/api";
import { tablesFrom } from "../../lib/lobby/load";
import { getTableChainId } from "../../lib/network";
import { getMe, serverApi } from "../../lib/server-api";

export const metadata: Metadata = {
  title: "Help",
  description: "Check your wallet, network and balances, and read the common questions about playing on TelcoinPoker.",
};

export default async function HelpPage() {
  const [me, chainId, tables] = await Promise.all([
    getMe(),
    getTableChainId(),
    // Null when the API cannot answer: the page then keeps trying from the browser.
    tablesFrom(() => serverApi<LobbyTableView[]>("/tables")).catch((error: unknown) => {
      if (error instanceof ApiError) return null;
      throw error;
    }),
  ]);
  return (
    <div className={styles.help}>
      <header>
        <h1>Help</h1>
        <p>Check your setup, or find your question below.</p>
      </header>
      <HelpView initialTables={tables} me={me} chainId={chainId} />
    </div>
  );
}
