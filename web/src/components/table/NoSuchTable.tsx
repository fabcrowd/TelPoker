import Link from "next/link";

/** Takes the felt's place for a table the server does not run. The drawer stays, so a balance can still be taken out. */
export function NoSuchTable({ tableId }: { tableId: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 24, textAlign: "center" }} data-testid="no-such-table">
      <h1 style={{ margin: 0, fontSize: 21 }}>There is no table {tableId}</h1>
      <p className="t-small c-2">The table service does not run it. The lobby lists the tables that are open.</p>
      <Link href="/" className="tp-btn primary">
        Back to the lobby
      </Link>
    </div>
  );
}
