export interface ShareableScorecardData {
  title: string;
  homeCode: string;
  awayCode: string;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  overs: string;
  runRate: number;
  targetRuns?: number | null;
  requiredRunRate?: number | null;
  resultSummary?: string | null;
  lastSeq: number;
  badgeLabel?: string;
}

/**
 * Generates an original, crisp PNG scorecard image on an offscreen canvas
 * using only real match figures, and triggers download or Web Share API.
 */
export async function shareOrDownloadScorecard(
  data: ShareableScorecardData,
): Promise<'shared' | 'downloaded' | 'unsupported'> {
  if (typeof document === 'undefined') return 'unsupported';

  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 'unsupported';

  // Background — deep graphite matching Krikbuzz Live visual identity
  ctx.fillStyle = '#111312';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle top accent gradient bar (emerald -> lime -> amber)
  const grad = ctx.createLinearGradient(0, 0, 1200, 0);
  grad.addColorStop(0, '#00875A');
  grad.addColorStop(0.55, '#B9F56A');
  grad.addColorStop(1, '#FF971F');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1200, 8);

  // Inner surface card
  ctx.fillStyle = '#171918';
  ctx.strokeStyle = '#2C312E';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(56, 56, 1088, 518, 28);
  ctx.fill();
  ctx.stroke();

  // Brand wordmark
  ctx.fillStyle = '#B9F56A';
  ctx.font = 'bold 26px "Plus Jakarta Sans", "DM Sans", system-ui, sans-serif';
  ctx.fillText('KRIKBUZZ LIVE', 104, 124);

  ctx.fillStyle = '#B8BCB9';
  ctx.font = '600 18px "DM Sans", system-ui, sans-serif';
  ctx.fillText(
    data.badgeLabel ?? `INNINGS ${data.inningsNumber}  ·  VERIFIED SEQ #${data.lastSeq}`,
    104,
    160,
  );

  // Match title
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 34px "Plus Jakarta Sans", system-ui, sans-serif';
  const truncatedTitle = data.title.length > 52 ? `${data.title.slice(0, 49)}…` : data.title;
  ctx.fillText(truncatedTitle, 104, 224);

  // Hero Score
  ctx.fillStyle = '#B9F56A';
  ctx.font = '800 128px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(`${data.totalRuns}/${data.wickets}`, 104, 382);

  // Overs & CRR
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 30px Inter, system-ui, sans-serif';
  ctx.fillText(`OVERS ${data.overs}    ·    CRR ${data.runRate.toFixed(2)}`, 104, 444);

  // Target / Result line
  ctx.fillStyle = '#93A4BA';
  ctx.font = '500 22px Inter, system-ui, sans-serif';
  if (data.resultSummary) {
    ctx.fillStyle = '#FBBF24';
    ctx.fillText(data.resultSummary, 104, 496);
  } else if (data.targetRuns) {
    const rrr = data.requiredRunRate ? `  ·  RRR ${data.requiredRunRate.toFixed(2)}` : '';
    ctx.fillText(`TARGET ${data.targetRuns}${rrr}`, 104, 496);
  } else {
    ctx.fillText(`${data.homeCode} vs ${data.awayCode}  ·  Simulated Demo Match`, 104, 496);
  }

  // Footer
  ctx.fillStyle = '#526378';
  ctx.font = '500 17px Inter, system-ui, sans-serif';
  ctx.fillText(`Generated ${new Date().toLocaleString()} · krikbuzz-live`, 104, 536);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return 'unsupported';

  const fileName = `krikbuzz-live-${data.homeCode.toLowerCase()}-vs-${data.awayCode.toLowerCase()}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });

  if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        title: `${data.title} — ${data.totalRuns}/${data.wickets}`,
        text: `${data.title}: ${data.totalRuns}/${data.wickets} (${data.overs} ov, CRR ${data.runRate.toFixed(2)})`,
        files: [file],
      });
      return 'shared';
    } catch {
      // Fall through to download if user cancels share or it's unsupported
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return 'downloaded';
}
