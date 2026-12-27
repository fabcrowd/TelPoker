import type { LobbyTableView } from "@telcoinpoker/shared";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { TablePage } from "../../../components/table/TablePage";
import { tablesFrom } from "../../../lib/lobby/load";
import { TABLE_ID_PATTERN, tableTitle } from "../../../lib/pageTitles";
import { getMeIfKnown, serverApi } from "../../../lib/server-api";
import { tableDescription } from "../../../lib/site";
import { queryText, replacedBy, tableNumber } from "../../../lib/tableNumbers";
import "../lamplight.css";

export const dynamic = "force-dynamic";

/** The server's table list, asked once per page; empty when it cannot be read, and each table then goes by its id. */
const listedTables = cache(async (): Promise<LobbyTableView[]> => {
  try {
    const tables = await tablesFrom(() => serverApi<LobbyTableView[]>("/tables"));
    return Array.isArray(tables) ? tables : [];
  } catch {
    // Whatever went wrong: the table page has to load, to offer its wallet exits.
    return [];
  }
});

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!TABLE_ID_PATTERN.test(id)) return {};
  // The title and the description name the table as people know it.
  const number = String(tableNumber(Number(id), await listedTables()));
  const title = tableTitle(number);
  return title === null ? {} : { title, description: tableDescription(number) };
}

export default async function TableRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const table = TABLE_ID_PATTERN.test(id) ? Number(id) : null;
  if (table === null) notFound();
  // The server already knows who is signed in; passing it down means the browser asks /api/me only when the server could not (and so logs no 401).
  const [{ me, known }, tables] = await Promise.all([getMeIfKnown(), listedTables()]);
  // An old link to a table that has been replaced leads to the one with its number, before anything of the old one shows.
  const to = replacedBy(table, tables);
  if (to !== null) redirect(`/table/${to}${queryText((await searchParams) ?? {})}`);
  return <TablePage tableId={table} initialMe={me} meKnown={known} initialNumber={tableNumber(table, tables)} />;
}
