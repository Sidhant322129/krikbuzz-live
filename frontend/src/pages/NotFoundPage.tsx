import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <section className="mx-auto max-w-md rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-8 text-center">
      <p className="text-sm font-semibold text-[var(--kb-accent)]">404</p>
      <h1 className="mt-2 text-2xl font-bold text-[var(--kb-text)]">Page not found</h1>
      <p className="mt-2 text-sm text-[var(--kb-text-muted)]">
        The route you requested does not exist.
      </p>
      <Link
        to="/"
        className="mt-6 inline-flex h-10 items-center justify-center rounded-lg bg-[var(--kb-accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)]"
      >
        Back to Status
      </Link>
    </section>
  );
}
