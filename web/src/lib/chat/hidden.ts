"use client";

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "tp-chat-hidden";

/** Reads a stored value; anything that is not a list of names counts as an empty list. */
export function parseHidden(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** The players whose messages this browser does not show. Usernames never change, so a name is enough. */
export function useHiddenPlayers(): { hidden: ReadonlySet<string>; hide: (username: string) => void; showAll: () => void } {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setHidden(new Set(parseHidden(localStorage.getItem(STORAGE_KEY)))), []);
  const save = useCallback((next: ReadonlySet<string>): void => {
    setHidden(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  }, []);
  const hide = useCallback((username: string) => save(new Set([...hidden, username])), [hidden, save]);
  const showAll = useCallback(() => save(new Set()), [save]);
  return { hidden, hide, showAll };
}
