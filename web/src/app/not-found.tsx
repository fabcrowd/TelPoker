/** In place of the framework's own page, which paints the body white. */
export default function NotFoundPage() {
  return (
    <div className="card card-narrow">
      <h1>Page not found</h1>
      <p className="muted">There is no page at this address.</p>
    </div>
  );
}
