export function ScoreboardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading live match scoreboard"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="kb-skeleton h-9 w-14 rounded-lg" />
          <div className="kb-skeleton h-6 w-52 rounded-lg" />
        </div>
        <div className="kb-skeleton h-7 w-20 rounded-full" />
      </div>
      <div className="mt-6 flex flex-wrap items-end gap-6">
        <div className="kb-skeleton h-14 w-36 rounded-xl" />
        <div className="kb-skeleton h-5 w-24 rounded-md" />
        <div className="kb-skeleton h-5 w-24 rounded-md" />
      </div>
      <div className="mt-6 flex gap-2">
        {Array.from({ length: 8 }).map((_, idx) => (
          <div key={idx} className="kb-skeleton h-9 w-9 rounded-lg" />
        ))}
      </div>
    </div>
  );
}

export function PanelSkeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div
      aria-busy="true"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5"
    >
      <div className="kb-skeleton h-3.5 w-24 rounded" />
      <div className="kb-skeleton mt-2 h-5 w-40 rounded" />
      <div className="mt-4 flex flex-col gap-2.5">
        {Array.from({ length: lines }).map((_, idx) => (
          <div key={idx} className="kb-skeleton h-10 w-full rounded-xl" />
        ))}
      </div>
    </div>
  );
}
