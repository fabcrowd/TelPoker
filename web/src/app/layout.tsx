import "@fontsource-variable/archivo/wdth.css";
import type { Viewport } from "next";
import type { ReactNode } from "react";
import { DisplayChain } from "../components/DisplayChain";
import { TabBar } from "../components/nav/TabBar";
import { OpenWalletBar } from "../components/OpenWalletBar";
import { SignInMarkerSweep } from "../components/SignInMarkerSweep";
import { WalletAccountGuard } from "../components/WalletAccountGuard";
import { getTableChainId } from "../lib/network";
import { getMe } from "../lib/server-api";
import { GROUND_COLOR, siteMetadata } from "../lib/site";
import { setDisplayChain } from "../lib/unit";
import { Footer } from "./Footer";
import { Header } from "./Header";
import { HideAtTable } from "./HideAtTable";
import { SkipLink } from "./SkipLink";
import "./globals.css";

// Archivo (SIL OFL) is self-hosted from the npm package, so builds and runs need no network. wdth.css carries the weight and width axes.

export const metadata = siteMetadata();
export const viewport: Viewport = { themeColor: GROUND_COLOR };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [me, chainId] = await Promise.all([getMe(), getTableChainId()]);
  // The server has two module graphs: this sets the one server components read, DisplayChain the one client components read.
  if (chainId !== null) setDisplayChain(chainId);
  return (
    <html lang="en">
      <body>
        <DisplayChain chainId={chainId}>
        <SignInMarkerSweep />
        <SkipLink />
        <HideAtTable>
          <Header me={me} />
        </HideAtTable>
        <main id="main" className="page">
          <WalletAccountGuard me={me} />
          {children}
        </main>
        <HideAtTable>
          <Footer chainId={chainId} />
        </HideAtTable>
        <HideAtTable>
          <TabBar />
        </HideAtTable>
        <OpenWalletBar />
        </DisplayChain>
      </body>
    </html>
  );
}
