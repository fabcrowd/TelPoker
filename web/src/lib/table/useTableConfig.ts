"use client";

import type { TableServiceConfig } from "@telcoinpoker/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../api";
import { parseTableConfig, rememberConfig, rememberedConfig } from "./rememberedConfig";

const RETRY_BASE_MS = 1000;
const RETRY_CAP_MS = 30_000;

export interface TableConfig {
  config: TableServiceConfig | null;
  /** Set while the last load failed; it goes away with the next one that works. */
  error: string | null;
  /** True while the service does not answer and `config` is the last one it gave this browser. */
  remembered: boolean;
  /** Loads the config now, instead of waiting for the next automatic try. */
  reload: () => void;
}

/**
 * Loads the table service's config and keeps trying, less and less often, until it has it. While the load fails the page runs on the
 * last config this browser got for the table, if any. `onReplaced` runs when a later load replaces an earlier or a remembered one.
 */
export function useTableConfig(tableId: number, onReplaced: () => void): TableConfig {
  const [config, setConfig] = useState<TableServiceConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const replacedRef = useRef(onReplaced);
  replacedRef.current = onReplaced;
  const loaded = useRef(false);
  const failures = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Only the newest load may report: an older answer, or one after the page is gone, is dropped.
  const newest = useRef(0);

  const reload = useCallback((): void => {
    clearTimeout(timer.current);
    const id = ++newest.current;
    apiRequest<TableServiceConfig>("/api/table/config")
      .then((r) => {
        if (id !== newest.current) return;
        const fetched = parseTableConfig(r.data);
        if (fetched === null) throw new Error("The table service sent an unreadable config.");
        failures.current = 0;
        setError(null);
        setConfig(fetched);
        rememberConfig(tableId, fetched);
        if (loaded.current) replacedRef.current();
        loaded.current = true;
      })
      .catch(() => {
        if (id !== newest.current) return;
        if (!loaded.current) {
          const last = rememberedConfig(tableId);
          setConfig(last);
          loaded.current = last !== null;
        }
        setError("The table service is not reachable right now.");
        timer.current = setTimeout(reload, Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** failures.current));
        failures.current += 1;
      });
  }, [tableId]);

  useEffect(() => {
    reload();
    return () => {
      newest.current += 1;
      clearTimeout(timer.current);
    };
  }, [reload]);

  return { config, error, remembered: error !== null && config !== null, reload };
}
