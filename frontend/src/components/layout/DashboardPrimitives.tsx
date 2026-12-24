import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, type LucideIcon } from 'lucide-react';

/**
 * Shared layout & UI composition primitives inspired by shadcn/ui conventions
 * (semantic tokens, explicit composition, gap-based flow, consistent radii/spacing).
 */

export function DashboardContainer({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`mx-auto w-full max-w-[var(--kb-container-max)] px-3 sm:px-5 lg:px-6 ${className}`}
    >
      {children}
    </div>
  );
}

/**
 * Asymmetric 12-column dashboard layout with independent vertical column stacks.
 * Placing cards inside separate `main` (8 cols) and `rail` (4 cols) flex stacks
 * guarantees that tall cards in one column NEVER force dead vertical voids in the other.
 */
export function DashboardSplitGrid({
  main,
  rail,
  className = '',
  ratio = '8-4',
}: {
  main: ReactNode;
  rail: ReactNode;
  className?: string;
  ratio?: '8-4' | '7-5' | 'main-sidebar';
}) {
  const gridCols =
    ratio === 'main-sidebar'
      ? 'lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_340px]'
      : ratio === '7-5'
        ? 'lg:grid-cols-12'
        : 'lg:grid-cols-12';

  const mainSpan =
    ratio === 'main-sidebar' ? 'min-w-0' : ratio === '7-5' ? 'lg:col-span-7' : 'lg:col-span-8';
  const railSpan =
    ratio === 'main-sidebar' ? 'min-w-0' : ratio === '7-5' ? 'lg:col-span-5' : 'lg:col-span-4';

  return (
    <div className={`grid grid-cols-1 items-start gap-4 xl:gap-5 ${gridCols} ${className}`}>
      <div className={`flex min-w-0 flex-col gap-4 xl:gap-5 ${mainSpan}`}>{main}</div>
      <div className={`flex min-w-0 flex-col gap-4 xl:gap-5 ${railSpan}`}>{rail}</div>
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
  className = '',
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`mb-3.5 flex flex-wrap items-end justify-between gap-2.5 ${className}`}>
      <div className="min-w-0">
        <h1 className="text-[24px] leading-tight font-bold tracking-[-0.04em] text-[var(--kb-text)] sm:text-[28px]">
          {title}
        </h1>
        {subtitle && <p className="mt-0.5 text-[13px] text-[var(--kb-text-muted)]">{subtitle}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

export function SectionHeader({
  id,
  title,
  meta,
  action,
  className = '',
}: {
  id?: string;
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 ${className}`}>
      <div className="flex min-w-0 items-center gap-2">
        <h2
          id={id}
          className="truncate text-[18px] font-bold tracking-[-0.035em] text-[var(--kb-text)]"
        >
          {title}
        </h2>
        {meta}
      </div>
      {action && <div className="flex shrink-0 items-center gap-1.5">{action}</div>}
    </div>
  );
}

export function CardHeaderAction({
  to,
  label,
  className = '',
}: {
  to: string;
  label: string;
  className?: string;
}) {
  return (
    <Link
      to={to}
      className={`kb-press inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--kb-surface-elevated)] px-3 text-[12px] font-bold text-[var(--kb-text-secondary)] hover:bg-[var(--kb-accent-soft)] hover:text-[var(--kb-accent-text)] ${className}`}
    >
      <span className="whitespace-nowrap">{label}</span>
      <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
    </Link>
  );
}

export type StatTone = 'neutral' | 'accent' | 'orange' | 'four' | 'six' | 'wicket';

const STAT_TONE_MAP: Record<StatTone, { bg: string; label: string; value: string }> = {
  neutral: {
    bg: 'bg-[var(--kb-surface-elevated)]',
    label: 'text-[var(--kb-text-muted)]',
    value: 'text-[var(--kb-text)]',
  },
  accent: {
    bg: 'bg-[var(--kb-accent-soft)]',
    label: 'text-[var(--kb-accent-text)]',
    value: 'text-[var(--kb-accent-text)]',
  },
  orange: {
    bg: 'bg-[var(--kb-orange-soft)]',
    label: 'text-[var(--kb-warning)]',
    value: 'text-[var(--kb-warning)]',
  },
  four: {
    bg: 'bg-[var(--kb-four-soft)]',
    label: 'text-[var(--kb-four-text)]',
    value: 'text-[var(--kb-four-text)]',
  },
  six: {
    bg: 'bg-[var(--kb-six-soft)]',
    label: 'text-[var(--kb-six-text)]',
    value: 'text-[var(--kb-six-text)]',
  },
  wicket: {
    bg: 'bg-[var(--kb-wicket-soft)]',
    label: 'text-[var(--kb-wicket-text)]',
    value: 'text-[var(--kb-wicket-text)]',
  },
};

export function StatTile({
  label,
  value,
  tone = 'neutral',
  className = '',
}: {
  label: string;
  value: ReactNode;
  tone?: StatTone;
  className?: string;
}) {
  const styles = STAT_TONE_MAP[tone];
  return (
    <div className={`rounded-[14px] px-3 py-2.5 ${styles.bg} ${className}`}>
      <dt className={`text-[11px] font-semibold ${styles.label}`}>{label}</dt>
      <dd className={`kb-num mt-0.5 text-[20px] leading-tight font-bold ${styles.value}`}>
        {value}
      </dd>
    </div>
  );
}

export function StatusBadge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  tone?: StatTone;
  className?: string;
}) {
  const toneClass =
    tone === 'accent'
      ? 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]'
      : tone === 'orange'
        ? 'bg-[var(--kb-orange-soft)] text-[var(--kb-warning)]'
        : tone === 'four'
          ? 'bg-[var(--kb-four-soft)] text-[var(--kb-four-text)]'
          : tone === 'six'
            ? 'bg-[var(--kb-six-soft)] text-[var(--kb-six-text)]'
            : tone === 'wicket'
              ? 'bg-[var(--kb-wicket-soft)] text-[var(--kb-wicket-text)]'
              : 'bg-[var(--kb-surface-elevated)] text-[var(--kb-text-secondary)]';
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${toneClass} ${className}`}
    >
      {children}
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className = '',
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-[16px] bg-[var(--kb-surface-elevated)] px-4 py-6 text-center ${className}`}
    >
      <span
        aria-hidden="true"
        className="mb-2.5 inline-flex size-10 items-center justify-center rounded-full bg-[var(--kb-surface)] text-[var(--kb-text-muted)] shadow-[var(--kb-shadow-sm)]"
      >
        <Icon className="size-4" />
      </span>
      <p className="text-[13.5px] font-bold text-[var(--kb-text)]">{title}</p>
      <p className="mt-1 max-w-[30ch] text-[12px] leading-relaxed text-[var(--kb-text-muted)]">
        {description}
      </p>
      {action && <div className="mt-3.5">{action}</div>}
    </div>
  );
}
