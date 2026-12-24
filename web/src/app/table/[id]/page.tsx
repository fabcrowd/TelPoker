import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TablePage } from "../../../components/table/TablePage";
import { TABLE_ID_PATTERN, tableTitle } from "../../../lib/pageTitles";
import { getMe } from "../../../lib/server-api";
import "../lamplight.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const title = tableTitle((await params).id);
  return title === null ? {} : { title };
}

export default async function TableRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const table = TABLE_ID_PATTERN.test(id) ? Number(id) : null;
  if (table === null) notFound();
  // The server already knows who is signed in; passing it down means the browser never asks /api/me (and never logs a 401).
  return <TablePage tableId={table} initialMe={await getMe()} />;
}
