import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  HelpCircle,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { AskResponse } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'How many sixes have been hit?',
  'What happened in the last over?',
  'Who has taken the most wickets?',
  'Sabse zyada runs kisne banaye?',
  'Kitne chhakke lage?',
];

interface AskHistoryItem {
  id: string;
  question: string;
  response: AskResponse;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function AskTheMatchPanel({ matchId = 'demo' }: { matchId?: string }) {
  const { user } = useAuth();
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<AskHistoryItem[]>([]);
  const [showEvidence, setShowEvidence] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const speechSupported = getSpeechRecognitionCtor() !== null;

  // Clear scoped Q&A history on logout so another user session never inherits it.
  useEffect(() => {
    if (!user) {
      setHistory([]);
      setShowEvidence(false);
    }
  }, [user]);

  const result = history[0] ?? null;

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
      const entry: AskHistoryItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        question: trimmed,
        response: data,
      };
      setHistory((prev) => [entry, ...prev].slice(0, 5));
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

  const handleCopy = async (item: AskHistoryItem) => {
    try {
      await navigator.clipboard.writeText(item.response.answer);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((id) => (id === item.id ? null : id)), 1500);
    } catch {
      // Clipboard unavailable in restricted browser contexts.
    }
  };

  const handleVoiceAsk = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || listening || loading) return;
    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setListening(true);
      setError(null);
      rec.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setQuestion(transcript);
          void ask(transcript);
        }
      };
      rec.onerror = () => {
        setListening(false);
        setError('Voice input was unavailable. Please type your question.');
      };
      rec.onend = () => setListening(false);
      rec.start();
    } catch {
      setListening(false);
      setError('Voice input could not start in this browser.');
    }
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
          placeholder="Ask in English or Hinglish about score, wickets, sixes…"
          className="h-11 flex-1 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-3 text-xs text-[var(--kb-text)] placeholder:text-[var(--kb-text-muted)]/70 sm:text-sm"
        />
        {speechSupported && (
          <button
            type="button"
            disabled={loading}
            onClick={handleVoiceAsk}
            aria-label={listening ? 'Listening for question' : 'Ask with voice'}
            aria-pressed={listening}
            className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-colors disabled:opacity-60 ${
              listening
                ? 'border-[var(--kb-danger)] bg-[var(--kb-danger-soft)] text-[var(--kb-danger)]'
                : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text)] hover:border-[var(--kb-accent)]'
            }`}
          >
            {listening ? (
              <MicOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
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
          <div className="flex items-start justify-between gap-2">
            <p className="text-[11px] font-semibold text-[var(--kb-text-muted)]">
              Q: {result.question}
            </p>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCopy(result)}
                aria-label="Copy answer"
                className="rounded p-1 text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-text)]"
              >
                {copiedId === result.id ? (
                  <Check className="h-3.5 w-3.5 text-[var(--kb-accent)]" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setHistory([]);
                  setShowEvidence(false);
                }}
                aria-label="Clear question history"
                className="rounded p-1 text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <p className="mt-1 text-sm leading-relaxed font-medium text-[var(--kb-text)]">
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
              <div className="mt-1 flex flex-wrap gap-1.5">
                {result.response.evidence.refs.map((ref) => (
                  <a
                    key={ref}
                    href="#section-scorecard"
                    className="rounded border border-[var(--kb-border)] bg-[var(--kb-surface)] px-1.5 py-0.5 text-[10px] text-[var(--kb-accent)] hover:underline"
                  >
                    {ref}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {history.length > 1 && (
        <ul className="mt-3 space-y-1 border-t border-[var(--kb-border)] pt-2.5 text-[11px] text-[var(--kb-text-muted)]">
          {history.slice(1).map((item) => (
            <li key={item.id} className="truncate">
              <strong className="text-[var(--kb-text)]">Q:</strong> {item.question}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
