import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TablePage } from "../../../components/table/TablePage";
import { TABLE_ID_PATTERN, tableTitle } from "../../../lib/pageTitles";
import { getMeIfKnown } from "../../../lib/server-api";
import { tableDescription } from "../../../lib/site";
import "../lamplight.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const title = tableTitle(id);
  return title === null ? {} : { title, description: tableDescription(id) };
}

export default async function TableRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const table = TABLE_ID_PATTERN.test(id) ? Number(id) : null;
  if (table === null) notFound();
  // The server already knows who is signed in; passing it down means the browser asks /api/me only when the server could not (and so logs no 401).
  const { me, known } = await getMeIfKnown();
  return <TablePage tableId={table} initialMe={me} meKnown={known} />;
}
