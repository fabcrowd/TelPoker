// The test-TEL claim of the testnet slice (PLAN §3.12 "New-player path"). GET /api/faucet says what a claim would give and
// whether the caller has claimed; POST /api/faucet/claim sends it to the signed-in wallet. Wei travel as decimal strings.
// A server offers it only on a testnet and only when it holds a faucet key of its own, which is never the relayer key.

export interface FaucetClaimView {
  amountWei: string;
  txHash: `0x${string}`;
  /** ISO 8601. */
  claimedAt: string;
}

export interface FaucetView {
  /** False when the server has no faucet. The page then shows only the public faucet link. */
  enabled: boolean;
  /** Wei one claim sends; "0" when the faucet is off. */
  amountWei: string;
  /**
   * Whether a claim would be sent now: false when the faucet is off, short of funds, today's claims are used up, or the
   * caller's own transfer failed.
   */
  available: boolean;
  /** Set when only the caller's network has used up its claims of the UTC day: `available` is false, and true again at 00:00 UTC. */
  networkLimited?: true;
  /** Set when the caller's only transfer failed and will not be tried again: `claim` stays null and `available` is false. */
  failed?: true;
  /** The caller's own claim: null when signed out or not yet claimed. One claim per account. */
  claim: FaucetClaimView | null;
}
