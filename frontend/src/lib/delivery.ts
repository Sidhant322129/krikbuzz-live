/**
 * Formats a cricket delivery outcome with semantically distinct broadcast tokens:
 * - Dot: quiet slate
 * - 1/2/3: clean neutral elevated
 * - 4: electric sky blue (#38BDF8 dark / #0284C7 light)
 * - 6: championship gold (#FBBF24 dark / #B45309 light)
 * - W: crisp crimson red (#FB5B68 dark / #BE123C light)
 * - Wd/Nb: warm amber outline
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
        'bg-[var(--kb-wicket)] text-white border-[var(--kb-wicket)] font-extrabold shadow-xs',
    };
  }
  if (b.extraType === 'wide') {
    return {
      text: b.totalRuns > 1 ? `${b.totalRuns}Wd` : 'Wd',
      label: `Wide, ${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`,
      className:
        'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)] border-[var(--kb-warning)]/45 font-bold',
    };
  }
  if (b.extraType === 'no_ball') {
    return {
      text: b.totalRuns > 1 ? `${b.totalRuns}Nb` : 'Nb',
      label: `No ball, ${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`,
      className:
        'bg-[var(--kb-freehit-soft)] text-[var(--kb-freehit)] border-[var(--kb-freehit)]/45 font-bold',
    };
  }
  if (b.totalRuns === 6) {
    return {
      text: '6',
      label: 'Six',
      className:
        'bg-[var(--kb-six)] text-[#0B1320] border-[var(--kb-six)] font-extrabold shadow-xs',
    };
  }
  if (b.totalRuns === 4) {
    return {
      text: '4',
      label: 'Four',
      className:
        'bg-[var(--kb-four)] text-[#08121E] border-[var(--kb-four)] font-extrabold shadow-xs',
    };
  }
  if (b.totalRuns === 0) {
    return {
      text: '•',
      label: 'Dot ball',
      className:
        'bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] border-[var(--kb-border)] font-semibold',
    };
  }
  return {
    text: String(b.totalRuns),
    label: `${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}`,
    className:
      'bg-[var(--kb-surface-elevated)] text-[var(--kb-text)] border-[var(--kb-border-strong)] font-semibold',
  };
}
