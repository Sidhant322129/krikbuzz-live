import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';

export function NotFoundPage() {
  return (
    <section className="kb-card kb-animate-enter mx-auto mt-10 max-w-md p-8 text-center">
      <div className="mb-4 flex justify-center">
        <BrandMark size={44} />
      </div>
      <p className="kb-num font-mono text-sm font-extrabold text-[var(--kb-accent-text)]">404</p>
      <h1 className="mt-2 text-2xl font-extrabold text-[var(--kb-text)]">Page not found</h1>
      <p className="mt-2 text-sm text-[var(--kb-text-muted)]">
        The route you requested does not exist in Krikbuzz Live.
      </p>
      <Link
        to="/"
        className="kb-press mt-6 inline-flex h-[44px] items-center justify-center rounded-full bg-[var(--kb-accent)] px-6 text-sm font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)]"
      >
        Back to Match Centre
      </Link>
    </section>
  );
}
