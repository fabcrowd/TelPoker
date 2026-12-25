"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** A real table's address, the same rule as the route: any other /table/ address shows the not-found page. */
export const TABLE_PATH = /^\/table\/[1-9][0-9]{0,8}\/?$/;

/** The practice table is a table too, with a bar of its own. */
export const PRACTICE_PATH = /^\/practice\/?$/;

/** The table page has one bar of its own, with the links of the site header in it, so the site header and footer stay away there. */
export function HideAtTable({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "";
  return TABLE_PATH.test(path) || PRACTICE_PATH.test(path) ? null : children;
}
