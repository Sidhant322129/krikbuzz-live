export function ScoreboardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading live match scoreboard"
      className="grid grid-cols-1 items-start gap-4 xl:gap-5 lg:grid-cols-12"
    >
      <div className="flex flex-col gap-4 xl:gap-5 lg:col-span-8">
        <div className="kb-hero-surface p-5 sm:p-6">
          <div className="flex items-center gap-3">
            <div className="h-4 w-16 rounded-full bg-white/15" />
            <div className="h-4 w-32 rounded-full bg-white/10" />
          </div>
          <div className="mt-4 h-8 w-56 rounded-xl bg-white/15" />
          <div className="mt-4 h-16 w-48 rounded-2xl bg-white/15" />
          <div className="mt-5 h-10 w-full rounded-xl bg-white/8" />
          <div className="mt-4 flex gap-2 border-t border-white/10 pt-3.5">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="size-8 rounded-full bg-white/12" />
            ))}
          </div>
        </div>
        <div className="kb-card kb-card-pad">
          <div className="kb-skeleton h-5 w-32 rounded-lg" />
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="kb-skeleton h-14 rounded-[14px]" />
            <div className="kb-skeleton h-14 rounded-[14px]" />
            <div className="kb-skeleton h-14 rounded-[14px]" />
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-4 xl:gap-5 lg:col-span-4">
        <div className="kb-card kb-card-pad">
          <div className="kb-skeleton h-4 w-28 rounded-full" />
          <div className="kb-skeleton mt-3 h-7 w-40 rounded-lg" />
          <div className="mt-4 grid grid-cols-3 gap-2">
            <div className="kb-skeleton h-16 rounded-[14px]" />
            <div className="kb-skeleton h-16 rounded-[14px]" />
            <div className="kb-skeleton h-16 rounded-[14px]" />
          </div>
          <div className="kb-skeleton mt-6 h-11 w-full rounded-full" />
        </div>
        <div className="kb-card kb-card-pad">
          <div className="kb-skeleton h-5 w-24 rounded-lg" />
          <div className="kb-skeleton mt-3 h-44 w-full rounded-[14px]" />
        </div>
      </div>
    </div>
  );
}

export function PanelSkeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div aria-busy="true" className="kb-card kb-card-pad">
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
