"use client";

import { useEffect } from "react";
import { hasSignInMarker, signInMarkerClaimed, takeSignInMarker } from "../lib/signIn";

/** Longer than a page takes to show its sign-in button. */
export const UNCLAIMED_MARKER_MS = 5_000;

/** Takes the MetaMask link's mark out of the address on a page where no sign-in button is going to, so a reload or a shared link does not keep it. */
export function SignInMarkerSweep() {
  useEffect(() => {
    if (!hasSignInMarker()) return;
    const timer = setTimeout(() => {
      if (!signInMarkerClaimed()) takeSignInMarker();
    }, UNCLAIMED_MARKER_MS);
    return () => clearTimeout(timer);
  }, []);
  return null;
}
