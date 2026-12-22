import type { Metadata } from "next";
import "@fontsource-variable/archivo/wdth.css";
import type { ReactNode } from "react";
import { getTableChainId } from "../lib/network";
import { getMe } from "../lib/server-api";
import { Footer } from "./Footer";
import { Header } from "./Header";
import { HideAtTable } from "./HideAtTable";
import "./globals.css";

// Archivo (SIL OFL) is self-hosted from the npm package, so builds and runs need no network. wdth.css carries the weight and width axes.

export const metadata: Metadata = { title: "TelcoinPoker", icons: { icon: "/favicon.svg" } };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [me, chainId] = await Promise.all([getMe(), getTableChainId()]);
  return (
    <html lang="en">
      <body>
        <HideAtTable>
          <Header me={me} />
        </HideAtTable>
        <main className="page">{children}</main>
        <HideAtTable>
          <Footer chainId={chainId} />
        </HideAtTable>
      </body>
    </html>
  );
}
