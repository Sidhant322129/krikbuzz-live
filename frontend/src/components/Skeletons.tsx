export function ScoreboardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading live match scoreboard"
      className="grid grid-cols-1 gap-[18px] lg:grid-cols-3"
    >
      <div className="kb-hero-surface p-6 sm:p-7 lg:col-span-2">
        <div className="flex items-center gap-3">
          <div className="h-4 w-16 rounded-full bg-white/15" />
          <div className="h-4 w-32 rounded-full bg-white/10" />
        </div>
        <div className="mt-5 h-8 w-56 rounded-xl bg-white/15" />
        <div className="mt-4 h-16 w-48 rounded-2xl bg-white/15" />
        <div className="mt-6 flex gap-2 border-t border-white/10 pt-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-8 w-8 rounded-full bg-white/12" />
          ))}
        </div>
      </div>
      <div className="kb-card p-6">
        <div className="kb-skeleton h-4 w-28 rounded-full" />
        <div className="kb-skeleton mt-3 h-7 w-40 rounded-lg" />
        <div className="mt-5 grid grid-cols-3 gap-2">
          <div className="kb-skeleton h-16 rounded-[15px]" />
          <div className="kb-skeleton h-16 rounded-[15px]" />
          <div className="kb-skeleton h-16 rounded-[15px]" />
        </div>
        <div className="kb-skeleton mt-8 h-12 w-full rounded-full" />
      </div>
    </div>
  );
}

export function PanelSkeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div aria-busy="true" className="kb-card p-6">
      <div className="kb-skeleton h-4 w-24 rounded-full" />
      <div className="kb-skeleton mt-2 h-6 w-40 rounded-lg" />
      <div className="mt-4 flex flex-col gap-2.5">
        {Array.from({ length: lines }).map((_, idx) => (
          <div key={idx} className="kb-skeleton h-10 w-full rounded-[14px]" />
        ))}
      </div>
    </div>
  );
}
