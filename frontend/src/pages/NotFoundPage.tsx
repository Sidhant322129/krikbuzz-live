import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';

export function NotFoundPage() {
  return (
    <section className="kb-animate-enter mx-auto mt-10 max-w-md rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-8 text-center shadow-[var(--kb-shadow-sm)]">
      <div className="mb-4 flex justify-center">
        <BrandMark size={44} />
      </div>
      <p className="kb-num font-mono text-sm font-extrabold text-[var(--kb-accent)]">404</p>
      <h1 className="mt-2 text-2xl font-extrabold text-[var(--kb-text)]">Page not found</h1>
      <p className="mt-2 text-sm text-[var(--kb-text-muted)]">
        The route you requested does not exist in Krikbuzz Live.
      </p>
      <Link
        to="/"
        className="kb-press mt-6 inline-flex h-10 items-center justify-center rounded-xl bg-[var(--kb-accent)] px-5 text-sm font-bold text-[#080D16] hover:bg-[var(--kb-accent-hover)]"
      >
        Back to Match Centre
      </Link>
    </section>
  );
}
