"use client";

import "./globals.css";

/** Shown when the root layout itself fails, so it brings its own document. */
export default function GlobalErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>TelcoinPoker</title>
        <main className="page">
          <div className="card card-narrow">
            <h1>Something went wrong</h1>
            <p className="muted">We could not load the site. Your TEL is held by the contracts, not by this page.</p>
            <button type="button" className="btn" onClick={reset}>
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
