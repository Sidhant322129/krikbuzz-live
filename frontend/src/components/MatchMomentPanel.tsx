import { useState, type FormEvent } from 'react';
import { Check, Clock, Copy, Radio, Send, Share2, Sparkles, X } from 'lucide-react';
import type { AskResponse, HistoricalSnapshotResponse } from '@krikbuzz/shared';
import { shareOrDownloadScorecard } from '../lib/share-scorecard';

interface MatchMomentPanelProps {
  matchId: string;
  seq: number;
  liveLastSeq: number;
  snapshot: HistoricalSnapshotResponse | null;
  loading: boolean;
  error: string | null;
  onReturnToLive: () => void;
  onDismiss: () => void;
}

const MOMENT_QUESTIONS = [
  'What is the score?',
  'Who is the top scorer?',
  'Who has taken the most wickets?',
  'How many sixes so far?',
];

/**
 * Signature Match Time Machine panel.
 * Displays the exact server-reconstructed historical state strictly as of `seq`
 * (never mixing later innings or next demo cycle), lets fans ask pinned AI
 * questions via `asOfSeq`, inspect evidence, copy a public moment link, share
 * a pinned scorecard PNG, and return to live without losing the WebSocket session.
 */
export function MatchMomentPanel({
  matchId,
  seq,
  liveLastSeq,
  snapshot,
  loading,
  error,
  onReturnToLive,
  onDismiss,
}: MatchMomentPanelProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [askResult, setAskResult] = useState<AskResponse | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [sharedCard, setSharedCard] = useState(false);

  const handleAsk = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || asking) return;
    setAsking(true);
    setAskError(null);
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question: trimmed, asOfSeq: seq }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Request failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as AskResponse;
      setAskResult(data);
      setQuestion('');
    } catch (err) {
      setAskError(err instanceof Error ? err.message : 'Unable to answer for this moment.');
    } finally {
      setAsking(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleAsk(question);
  };

  const handleCopyLink = async () => {
    try {
      const publicUrl = `${window.location.origin}/matches/${encodeURIComponent(matchId)}/commentary?seq=${seq}`;
      await navigator.clipboard.writeText(publicUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Clipboard may be restricted in non-HTTPS contexts.
    }
  };

  const handleShareMoment = async () => {
    if (!snapshot) return;
    const outcome = await shareOrDownloadScorecard({
      title: snapshot.title.replace(/\s*\(Simulated Demo\)\s*/i, ''),
      homeCode: snapshot.battingTeamCode,
      awayCode: snapshot.bowlingTeamCode,
      inningsNumber: snapshot.inningsNumber,
      totalRuns: snapshot.totalRuns,
      wickets: snapshot.wickets,
      overs: snapshot.overs,
      runRate: snapshot.runRate,
      targetRuns: snapshot.targetRuns,
      requiredRunRate: snapshot.requiredRunRate,
      lastSeq: snapshot.seq,
      badgeLabel: `MATCH MOMENT  ·  CYCLE #${snapshot.cycleNumber}  ·  AS OF SEQ #${snapshot.seq}`,
    });
    if (outcome !== 'unsupported') {
      setSharedCard(true);
      window.setTimeout(() => setSharedCard(false), 2000);
    }
  };

  const deliveriesBehind = Math.max(0, liveLastSeq - seq);

  return (
    <section
      role="region"
      aria-label={`Match Time Machine snapshot at delivery #${seq}`}
      className="kb-animate-enter mb-4 rounded-[24px] border border-[var(--kb-accent)]/40 bg-[var(--kb-surface)] p-4 shadow-[var(--kb-shadow-sm)] sm:p-5"
    >
      {/* Top Pin Badge vs Separate Live Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--kb-border)] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--kb-accent-soft)] px-3 py-1 text-[11px] font-bold tracking-wide text-[var(--kb-accent-text)] uppercase">
            <Clock className="size-3.5" aria-hidden="true" />
            As of seq #{seq}
          </span>
          {snapshot && (
            <span className="rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11px] font-semibold text-[var(--kb-text-secondary)]">
              Cycle #{snapshot.cycleNumber} · I{snapshot.inningsNumber} · Ov{' '}
              {snapshot.delivery.overNumber}.{snapshot.delivery.legalBallCount}
              {!snapshot.isCurrentCycle ? ' (archived cycle)' : ''}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            aria-label={`Live stream is currently at sequence ${liveLastSeq}`}
            className="kb-num inline-flex items-center gap-1.5 rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-text-muted)]"
          >
            <span className="size-1.5 rounded-full bg-[var(--kb-accent)]" aria-hidden="true" />
            LIVE #{liveLastSeq}
          </span>
          <button
            type="button"
            onClick={onReturnToLive}
            className="kb-press inline-flex items-center gap-1.5 rounded-full bg-[var(--kb-accent)] px-3 py-1.5 text-xs font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)]"
          >
            <Radio className="size-3" aria-hidden="true" />
            Return to live{deliveriesBehind > 0 ? ` (+${deliveriesBehind})` : ''}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close pinned moment"
            className="rounded-lg p-1 text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface-elevated)] hover:text-[var(--kb-text)]"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {loading && (
        <div className="mt-4 flex flex-col gap-2">
          <div className="kb-skeleton h-10 w-1/2 rounded-xl" />
          <div className="kb-skeleton h-16 w-full rounded-xl" />
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-xs font-semibold text-[var(--kb-danger)]">
          {error}
        </p>
      )}

      {snapshot && !loading && (
        <div className="mt-4 flex flex-col gap-4">
          {/* Pinned Historical Score & Delivery Fact */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[auto_1fr] md:items-center">
            <div className="rounded-2xl bg-[var(--kb-surface-elevated)] px-4 py-3">
              <p className="text-[10.5px] font-bold tracking-wider text-[var(--kb-text-muted)] uppercase">
                {snapshot.battingTeamCode} · Historical state
              </p>
              <p className="kb-num mt-0.5 text-3xl font-extrabold tracking-tight text-[var(--kb-text)]">
                {snapshot.totalRuns}/{snapshot.wickets}
                <span className="ml-2 text-sm font-semibold text-[var(--kb-text-muted)]">
                  ({snapshot.overs} ov)
                </span>
              </p>
              <p className="kb-num mt-0.5 text-[11px] text-[var(--kb-text-muted)]">
                CRR {snapshot.runRate.toFixed(2)}
                {snapshot.targetRuns ? ` · Target ${snapshot.targetRuns}` : ''}
                {snapshot.requiredRunRate !== null
                  ? ` · RRR ${snapshot.requiredRunRate.toFixed(2)}`
                  : ''}
              </p>
            </div>

            <div className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)]/60 p-3.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span
                  className={`rounded-md px-2 py-0.5 font-bold uppercase ${
                    snapshot.delivery.isWicket
                      ? 'bg-[var(--kb-wicket)] text-[var(--kb-wicket-ink)]'
                      : snapshot.delivery.boundaryType === 'six'
                        ? 'bg-[var(--kb-six)] text-[var(--kb-six-ink)]'
                        : snapshot.delivery.boundaryType === 'four'
                          ? 'bg-[var(--kb-four)] text-[var(--kb-four-ink)]'
                          : 'bg-[var(--kb-surface)] text-[var(--kb-text)]'
                  }`}
                >
                  {snapshot.delivery.isWicket
                    ? `WICKET (${snapshot.delivery.wicketType?.replace('_', ' ') ?? 'out'})`
                    : snapshot.delivery.boundaryType === 'six'
                      ? 'SIX'
                      : snapshot.delivery.boundaryType === 'four'
                        ? 'FOUR'
                        : `${snapshot.delivery.totalRuns} run${snapshot.delivery.totalRuns === 1 ? '' : 's'}`}
                </span>
                <span className="font-mono text-[var(--kb-text-muted)]">
                  {snapshot.delivery.bowlerName} to {snapshot.delivery.strikerName}
                </span>
                <span className="rounded bg-[var(--kb-surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">
                  {snapshot.delivery.commentarySource === 'ai' ? 'AI' : 'Fallback'}
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--kb-text)]">
                {snapshot.delivery.commentarySource === 'fallback'
                  ? snapshot.delivery.commentaryText.replace(
                      new RegExp(
                        `^((?:Free hit!\\s*)?)${snapshot.delivery.overNumber}\\.${snapshot.delivery.legalBallCount}:\\s*`,
                        'i',
                      ),
                      '$1',
                    )
                  : snapshot.delivery.commentaryText}
              </p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--kb-text-muted)]">
                {snapshot.battersAtCrease.length > 0 && (
                  <span>
                    Batters:{' '}
                    <strong className="text-[var(--kb-text-secondary)]">
                      {snapshot.battersAtCrease
                        .map((b) => `${b.name} ${b.runs}(${b.ballsFaced})`)
                        .join(' · ')}
                    </strong>
                  </span>
                )}
                {snapshot.currentBowler && (
                  <span>
                    Bowler:{' '}
                    <strong className="text-[var(--kb-text-secondary)]">
                      {snapshot.currentBowler.name} {snapshot.currentBowler.wickets}/
                      {snapshot.currentBowler.runsConceded} ({snapshot.currentBowler.overs})
                    </strong>
                  </span>
                )}
                {snapshot.partnership && (
                  <span>
                    Partnership:{' '}
                    <strong className="text-[var(--kb-text-secondary)]">
                      {snapshot.partnership.runs} ({snapshot.partnership.balls}b)
                    </strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Share & Copy Actions (Strictly public URL & pinned score, zero private data) */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="kb-press inline-flex items-center gap-1.5 rounded-full border border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--kb-text)] hover:border-[var(--kb-accent)]"
            >
              {copiedLink ? (
                <Check className="size-3.5 text-[var(--kb-accent-text)]" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5" aria-hidden="true" />
              )}
              {copiedLink ? 'Moment link copied' : 'Copy moment link'}
            </button>
            <button
              type="button"
              onClick={() => void handleShareMoment()}
              className="kb-press inline-flex items-center gap-1.5 rounded-full border border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--kb-text)] hover:border-[var(--kb-accent)]"
            >
              {sharedCard ? (
                <Check className="size-3.5 text-[var(--kb-accent-text)]" aria-hidden="true" />
              ) : (
                <Share2 className="size-3.5" aria-hidden="true" />
              )}
              {sharedCard ? 'Moment card saved' : 'Share moment card'}
            </button>
          </div>

          {/* Pinned Historical Ask AI (strictly scoped via asOfSeq) */}
          <div className="rounded-2xl border border-[var(--kb-blue)]/25 bg-[var(--kb-blue-soft)]/35 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--kb-blue)]">
                <Sparkles className="size-3.5" aria-hidden="true" />
                Ask AI about this moment (pinned at #{seq})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {MOMENT_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={asking}
                    onClick={() => void handleAsk(q)}
                    className="kb-press rounded-full bg-[var(--kb-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--kb-text-secondary)] hover:text-[var(--kb-blue)] disabled:opacity-60"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleSubmit} className="mt-2.5 flex items-center gap-2">
              <label htmlFor="moment-ask-input" className="sr-only">
                Ask AI about match state at sequence {seq}
              </label>
              <input
                id="moment-ask-input"
                type="text"
                maxLength={240}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={`Ask strictly about the match as of seq #${seq}…`}
                className="h-9 flex-1 rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-3 text-xs text-[var(--kb-text)]"
              />
              <button
                type="submit"
                disabled={asking || !question.trim()}
                aria-label="Ask about this moment"
                className="kb-press inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--kb-accent)] text-[var(--kb-accent-ink)] disabled:opacity-60"
              >
                <Send className="size-3.5" aria-hidden="true" />
              </button>
            </form>

            {askError && (
              <p role="alert" className="mt-2 text-xs font-semibold text-[var(--kb-danger)]">
                {askError}
              </p>
            )}

            {askResult && (
              <div
                aria-live="polite"
                className="mt-2.5 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-3 text-xs"
              >
                <p className="font-medium text-[var(--kb-text)]">{askResult.answer}</p>
                <p className="kb-num mt-1.5 font-mono text-[10.5px] text-[var(--kb-text-muted)]">
                  Verified through seq #{askResult.evidence.verifiedThroughSeq} ·{' '}
                  {askResult.evidence.toolName} · {askResult.evidence.refs.join(', ')}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
