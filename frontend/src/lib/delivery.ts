/**
 * Formats a cricket delivery outcome matching the Krikbuzz-Motion.html palette:
 * - Dot: quiet circle
 * - 1/2/3: clean neutral chip
 * - 4: sky blue (#90CEFF) with dark navy ink (#082949)
 * - 6: lime (#BAFF6D) with forest ink (#192711)
 * - W: coral (#FF8C75) with dark espresso ink (#34140E)
 * - Wd/Nb: warm amber / indigo outline
 */
export function getDeliveryChipMeta(b: {
  totalRuns: number;
  extraType: string;
  isWicket: boolean;
  freeHitDelivery?: boolean;
}): {
  text: string;
  label: string;
  className: string;
} {
  if (b.isWicket) {
    return {
      text: 'W',
      label: 'Wicket',
      className:
        'bg-[var(--kb-wicket)] text-[var(--kb-wicket-ink)] font-extrabold border border-transparent rounded-lg',
    };
  }
  if (b.extraType === 'wide') {
    return {
      text: b.totalRuns > 1 ? `${b.totalRuns}Wd` : 'Wd',
      label: `Wide, ${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`,
      className:
        'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)] font-bold border border-[var(--kb-warning)]/35 rounded-full',
    };
  }
  if (b.extraType === 'no_ball') {
    return {
      text: b.totalRuns > 1 ? `${b.totalRuns}Nb` : 'Nb',
      label: `No ball, ${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`,
      className:
        'bg-[var(--kb-freehit-soft)] text-[var(--kb-freehit)] font-bold border border-[var(--kb-freehit)]/35 rounded-full',
    };
  }
  if (b.totalRuns === 6) {
    return {
      text: '6',
      label: 'Six',
      className:
        'bg-[var(--kb-six)] text-[var(--kb-six-ink)] font-extrabold border border-transparent rounded-full',
    };
  }
  if (b.totalRuns === 4) {
    return {
      text: '4',
      label: 'Four',
      className:
        'bg-[var(--kb-four)] text-[var(--kb-four-ink)] font-extrabold border border-transparent rounded-full',
    };
  }
  if (b.totalRuns === 0) {
    return {
      text: '•',
      label: 'Dot ball',
      className:
        'bg-[var(--kb-surface-elevated)] text-[var(--kb-text-muted)] font-bold border border-transparent rounded-full',
    };
  }
  return {
    text: String(b.totalRuns),
    label: `${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`,
    className:
      'bg-[var(--kb-surface-elevated)] text-[var(--kb-text)] font-bold border border-transparent rounded-full',
  };
}
