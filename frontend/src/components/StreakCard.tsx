import { useEffect, useRef, useState } from 'react';
import type { MyPredictionsResponse } from '@krikbuzz/shared';

interface StreakCardProps {
  stats: MyPredictionsResponse['stats'];
}

/**
 * Dark graphite Prediction Streak card ported from Krikbuzz-Motion.html.
 * Rendered ONLY when authenticated and backed by real user prediction stats.
 * Animates only the newly lit checkmark circle when currentStreak increments.
 */
export function StreakCard({ stats }: StreakCardProps) {
  const streak = stats.currentStreak;
  const best = stats.bestStreak;
  const filledCount = Math.min(7, streak);
  const prevStreakRef = useRef<number>(streak);
  const [pulseIdx, setPulseIdx] = useState<number | null>(null);

  useEffect(() => {
    if (streak > prevStreakRef.current) {
      setPulseIdx(Math.min(6, streak - 1));
      const timer = window.setTimeout(() => setPulseIdx(null), 500);
      prevStreakRef.current = streak;
      return () => window.clearTimeout(timer);
    }
    prevStreakRef.current = streak;
    return undefined;
  }, [streak]);

  return (
    <article aria-label="Prediction streak" className="kb-streak-surface p-[21px] sm:p-6">
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-[43px] w-[43px] shrink-0 items-center justify-center rounded-[15px] bg-[#ff7d17]/18"
          >
            <svg width="24" height="28" viewBox="0 0 32 40">
              <path
                fill="#ff7d29"
                d="M17 0c3 12-10 15-7 22-3-2-3-6-3-7C-4 28 6 39 16 39c15 0 20-17 7-28 1 7-3 9-3 9S24 10 17 0Z"
              />
              <path fill="#ffe885" d="M16 19c0 6-7 7-6 13 1 9 14 8 13-1 0-5-4-6-7-12Z" />
            </svg>
          </div>
          <div>
            <small className="block text-[12px] text-[#b2b6b5]">Prediction streak</small>
            <h2 className="kb-num text-[21px] leading-tight font-bold tracking-[-0.04em] text-white">
              {streak} in a row
            </h2>
          </div>
        </div>
        <span className="kb-num shrink-0 rounded-full bg-[var(--kb-lime)]/16 px-2.5 py-1 text-[11px] font-bold text-[var(--kb-lime)]">
          {stats.accuracyPercentage}% acc
        </span>
      </div>

      <div className="mt-4 flex items-center gap-2" aria-label={`Current streak ${streak} of 7`}>
        {Array.from({ length: 7 }, (_, i) => {
          const isLit = i < filledCount;
          return (
            <span
              key={i}
              className={`flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${
                isLit
                  ? 'bg-[var(--kb-lime)] text-[#1d2614]'
                  : 'border-[1.5px] border-dashed border-[#878986] text-transparent'
              } ${pulseIdx === i ? 'kb-animate-chip' : ''}`}
              aria-hidden="true"
            >
              {isLit ? '✓' : ''}
            </span>
          );
        })}
        <small className="kb-num ml-auto text-[12px] text-[#b2b6b5]">Best {best}</small>
      </div>
    </article>
  );
}
