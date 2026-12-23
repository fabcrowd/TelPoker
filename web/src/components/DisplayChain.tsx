"use client";

import type { ReactNode } from "react";
import { setDisplayChain } from "../lib/unit";

/** Gives the browser's copy of the display unit the chain the server read. Set while rendering, so no child formats before it. */
export function DisplayChain({ chainId, children }: { chainId: number | null; children: ReactNode }) {
  if (chainId !== null) setDisplayChain(chainId);
  return <>{children}</>;
}
