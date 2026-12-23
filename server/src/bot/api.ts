// The public HTTP API, used as a browser uses it: sign in with the wallet, keep the session cookie, claim a profile.
import type { ApiResponse, LobbyTableView, MyAccount } from "@telcoinpoker/shared";
import type { PrivateKeyAccount } from "viem/accounts";
import { parseSiweMessage } from "viem/siwe";

const SESSION_COOKIE = "tp_session=";
const REQUEST_TIMEOUT_MS = 15_000;
const COUNTRY = "US";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    path: string,
  ) {
    super(`${path} answered ${status} ${code}`);
    this.name = "ApiError";
  }
}

export interface BotApiConfig {
  apiOrigin: string;
  webOrigin: string;
  chainId: number;
  account: PrivateKeyAccount;
}

export class BotApi {
  readonly #config: BotApiConfig;
  #cookie: string | null = null;

  constructor(config: BotApiConfig) {
    this.#config = config;
  }

  /** The bot's username, claiming one first when it has none. Bots stay off the leaderboards. */
  async ensureProfile(names: readonly string[]): Promise<string> {
    const { profile } = await this.#signedIn<MyAccount>("GET", "/api/me");
    const mine = profile ?? (await this.#claimProfile(names)).profile;
    if (mine === null) throw new Error("the profile was not created");
    if (mine.showOnLeaderboards) await this.#signedIn("PATCH", "/api/me/profile", { showOnLeaderboards: false });
    return mine.username;
  }

  /** The table as the lobby lists it, or null when the server has no such table. */
  async table(id: number): Promise<LobbyTableView | null> {
    const tables = await this.#request<LobbyTableView[]>("GET", "/api/tables");
    return tables.find((t) => t.id === id) ?? null;
  }

  async #claimProfile(names: readonly string[]): Promise<MyAccount> {
    for (const username of names) {
      try {
        return await this.#signedIn<MyAccount>("POST", "/api/me/profile", { username, country: COUNTRY });
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "USERNAME_TAKEN") throw error;
      }
    }
    throw new Error("every bot name is taken");
  }

  /** Signs in first when there is no session, and again when the server says it has expired. */
  async #signedIn<T>(method: string, path: string, body?: object): Promise<T> {
    if (this.#cookie === null) await this.#signIn();
    try {
      return await this.#request<T>(method, path, body);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      await this.#signIn();
      return this.#request<T>(method, path, body);
    }
  }

  async #signIn(): Promise<void> {
    const { account, chainId, webOrigin } = this.#config;
    this.#cookie = null;
    const { message } = await this.#request<{ message: string }>("POST", "/api/auth/challenge", { address: account.address });
    const asked = parseSiweMessage(message);
    // Sign only a sign-in request for this site, this chain and this wallet.
    if (asked.domain !== new URL(webOrigin).host || asked.chainId !== chainId || asked.address?.toLowerCase() !== account.address.toLowerCase()) {
      throw new Error("the sign-in message is not for this site, chain and wallet");
    }
    await this.#request("POST", "/api/auth/verify", { message, signature: await account.signMessage({ message }) });
    if (this.#cookie === null) throw new Error("the sign-in set no session cookie");
  }

  async #request<T>(method: string, path: string, body?: object): Promise<T> {
    const { apiOrigin, webOrigin } = this.#config;
    const res = await fetch(`${apiOrigin}${path}`, {
      method,
      headers: {
        origin: webOrigin,
        ...(this.#cookie === null ? {} : { cookie: this.#cookie }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const session = res.headers.getSetCookie().find((c) => c.startsWith(SESSION_COOKIE));
    if (session !== undefined) this.#cookie = session.split(";")[0] ?? null;
    const answer = (await res.json().catch(() => null)) as ApiResponse<T> | null;
    if (answer === null) throw new ApiError(res.status, "NOT_JSON", path);
    if (!answer.success) throw new ApiError(res.status, answer.error.code, path);
    return answer.data;
  }
}
