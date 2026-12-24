import { validateUsername } from "@telcoinpoker/shared";

/** The table ids the /table/[id] route accepts. */
export const TABLE_ID_PATTERN = /^[1-9][0-9]{0,8}$/;

export function tableTitle(id: string): string | null {
  return TABLE_ID_PATTERN.test(id) ? `Table ${id}` : null;
}

function decoded(param: string): string | null {
  try {
    return decodeURIComponent(param);
  } catch {
    // Not valid percent-encoding, so not a username.
    return null;
  }
}

export function playerTitle(param: string): string {
  const name = decoded(param);
  const result = name === null ? null : validateUsername(name);
  return result?.ok ? result.username : "Player";
}

export function turnTitle(base: string): string {
  return `Your turn · ${base}`;
}
