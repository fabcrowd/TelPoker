// The one rule about the signed-in account and the wallet's: the table (useWalletSession) and every other page (WalletAccountGuard) use it.
import { apiRequest } from "./api";

/** How the wallet left the signed-in account, from the accounts it shares now, or null while it is still on it. */
export function accountLeft(signedIn: string, accounts: readonly string[]): "locked" | "switched" | null {
  if (accounts[0] === undefined) return "locked";
  return accounts[0].toLowerCase() === signedIn.toLowerCase() ? null : "switched";
}

/** Whether the server confirmed that the session has ended. A failed request leaves it alive. */
export async function endSession(): Promise<boolean> {
  return apiRequest<Record<string, never>>("/api/auth/logout", { method: "POST" }).then(
    () => true,
    () => false,
  );
}
