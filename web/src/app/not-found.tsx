import type { Metadata } from "next";
import Link from "next/link";
import { StatusPage } from "../components/status/StatusPage";

export const metadata: Metadata = { title: "Page not found" };

/** In place of the framework's own page, which paints the body white. */
export default function NotFoundPage() {
  return (
    <StatusPage title="Page not found" text="There is no page at this address." lamp="lit">
      <Link href="/" className="btn">
        Go to the lobby
      </Link>
      <Link href="/leaderboard" className="btn btn-secondary">
        See the leaderboard
      </Link>
    </StatusPage>
  );
}
