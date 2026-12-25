/**
 * The one known player of the browser tests (the "My hands" page needs hands that exist before the test signs in).
 * Plain constants only: the Playwright tests import this file too.
 */

/** A throwaway test key, generated for these tests only. It is public here and must never hold funds. */
export const E2E_PLAYER_KEY = "0x244497497ab6a0556a0da3c25182ddacc39ea3c2809046b33b08797383198312";
export const E2E_PLAYER_ADDRESS = "0xBfda4fFeCc7017F3E79929790af95ADBf4Bf823f";

export const E2E_HAND_COUNT = 25;

/** The made-up settle hash of seeded hand `n`; only the even-numbered hands carry cards and a hash. */
export const e2eSettleHash = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

/**
 * The e2e server runs no tables, so it names no chain and the page has no explorer to link to. A browser that sends this
 * cookie is told the mainnet chain; every other test keeps seeing no table service.
 */
export const E2E_CHAIN_COOKIE = "tp_e2e_chain";
