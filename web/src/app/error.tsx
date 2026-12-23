"use client";

import Link from "next/link";
import { StatusPage } from "../components/status/StatusPage";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <StatusPage title="Something went wrong" text="We could not load this page. The server may be unavailable." lamp="out">
      <button type="button" className="btn" onClick={reset}>
        Try again
      </button>
      <Link href="/" className="btn btn-secondary">
        Go to the lobby
      </Link>
      <Link href="/leaderboard" className="btn btn-secondary">
        See the leaderboard
      </Link>
    </StatusPage>
  );
}
