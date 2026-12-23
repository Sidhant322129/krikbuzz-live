import { useEffect, useRef, useState } from 'react';

interface RollingScoreProps {
  value: string;
  className?: string;
}

/**
 * Renders a tabular score string (e.g. "142/4") where only the individual
 * digits that changed roll smoothly into place using GPU-composited transform/opacity.
 * Highlights the "/wickets" portion in signature lime inside the charcoal hero.
 */
export function RollingScore({ value, className = '' }: RollingScoreProps) {
  const prevRef = useRef<string>(value);
  const [versions, setVersions] = useState<number[]>(() => value.split('').map(() => 0));

  useEffect(() => {
    const prev = prevRef.current;
    if (prev === value) return;

    const nextChars = value.split('');
    const prevChars = prev.split('');
    setVersions((curr) =>
      nextChars.map((ch, idx) => {
        const oldCh = prevChars[idx];
        const prevVersion = curr[idx] ?? 0;
        return oldCh !== ch ? prevVersion + 1 : prevVersion;
      }),
    );
    prevRef.current = value;
  }, [value]);

  const slashIdx = value.indexOf('/');

  return (
    <span className={`kb-num inline-flex items-baseline ${className}`} aria-label={value}>
      {value.split('').map((ch, idx) => {
        const ver = versions[idx] ?? 0;
        const isWicketPart = slashIdx >= 0 && idx >= slashIdx;
        return (
          <span
            key={`${idx}-${ver}`}
            aria-hidden="true"
            className={`${ver > 0 ? 'kb-animate-digit' : 'inline-block'} ${
              isWicketPart ? 'text-[#c2fc88]' : ''
            }`}
          >
            {ch}
          </span>
        );
      })}
    </span>
  );
}
