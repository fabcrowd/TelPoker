import { notFound } from "next/navigation";
import { TablePage } from "../../../components/table/TablePage";
import { getMe } from "../../../lib/server-api";
import "../lamplight.css";

export const dynamic = "force-dynamic";

export default async function TableRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const table = /^[1-9][0-9]{0,8}$/.test(id) ? Number(id) : null;
  if (table === null) notFound();
  // The server already knows who is signed in; passing it down means the browser never asks /api/me (and never logs a 401).
  return <TablePage tableId={table} initialMe={await getMe()} />;
}
