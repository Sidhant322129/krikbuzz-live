import { useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, HelpCircle, Send, ShieldCheck } from 'lucide-react';
import type { AskResponse } from '@krikbuzz/shared';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'How many sixes have been hit?',
  'What happened in the last over?',
  'Who has taken the most wickets?',
  'What is the current run rate?',
];

export function AskTheMatchPanel({ matchId = 'demo' }: { matchId?: string }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ question: string; response: AskResponse } | null>(null);
  const [showEvidence, setShowEvidence] = useState(false);

  const ask = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setError(null);
    setShowEvidence(false);

    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question: trimmed }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Request failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as AskResponse;
      setResult({ question: trimmed, response: data });
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to answer question right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  return (
    <section
      aria-labelledby="ask-match-heading"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--kb-accent)] uppercase">
            <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Grounded Q&amp;A
          </p>
          <h2 id="ask-match-heading" className="mt-0.5 text-lg font-bold text-[var(--kb-text)]">
            Ask the Match
          </h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--kb-accent-soft)] px-2.5 py-1 text-[10px] font-semibold text-[var(--kb-accent)] uppercase">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          Verified DB Stats
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {SUGGESTED_QUESTIONS.map((sq) => (
          <button
            key={sq}
            type="button"
            disabled={loading}
            onClick={() => void ask(sq)}
            className="rounded-full border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-3 py-1 text-[11px] font-medium text-[var(--kb-text)] transition-colors hover:border-[var(--kb-accent)] hover:bg-[var(--kb-accent-soft)] disabled:opacity-60"
          >
            {sq}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-3 flex items-center gap-2">
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a factual question about the match
        </label>
        <input
          id="ask-match-input"
          type="text"
          maxLength={240}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, top scorer, run rate, wickets…"
          className="h-11 flex-1 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-3 text-xs text-[var(--kb-text)] placeholder:text-[var(--kb-text-muted)]/70 sm:text-sm"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          aria-label="Ask question"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--kb-accent)] text-white transition-colors hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>

      {loading && (
        <p className="mt-3 text-xs text-[var(--kb-text-muted)]">Checking verified match data…</p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-xs font-medium text-[var(--kb-danger)]">
          {error}
        </p>
      )}

      {result && (
        <div
          aria-live="polite"
          className="mt-4 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] p-3.5"
        >
          <p className="text-[11px] font-semibold text-[var(--kb-text-muted)]">
            Q: {result.question}
          </p>
          <p className="mt-1 text-sm font-medium leading-relaxed text-[var(--kb-text)]">
            {result.response.answer}
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="rounded bg-[var(--kb-surface)] px-2 py-0.5 font-semibold text-[var(--kb-text-muted)] uppercase">
              {result.response.source === 'direct_db'
                ? 'Direct DB Answer'
                : result.response.source === 'unsupported'
                  ? 'Unsupported'
                  : result.response.source}
            </span>
            <button
              type="button"
              onClick={() => setShowEvidence((v) => !v)}
              className="inline-flex items-center gap-1 font-semibold text-[var(--kb-accent)]"
            >
              View evidence
              {showEvidence ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
          {showEvidence && (
            <div className="mt-2 border-t border-[var(--kb-border)] pt-2 font-mono text-[11px] text-[var(--kb-text-muted)]">
              <p>Tool: {result.response.evidence.toolName}</p>
              <p>
                Innings: {result.response.evidence.inningsNumber} · Verified through seq #
                {result.response.evidence.verifiedThroughSeq}
              </p>
              <p>Refs: {result.response.evidence.refs.join(', ')}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
