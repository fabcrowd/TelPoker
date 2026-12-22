"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="card card-narrow">
      <h1>Something went wrong</h1>
      <p className="muted">We could not load this page. The server may be unavailable.</p>
      <button type="button" className="btn" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
