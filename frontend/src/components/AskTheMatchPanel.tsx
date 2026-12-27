import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  HelpCircle,
  Mic,
  MicOff,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AskResponse } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';

const SUGGESTED_QUESTIONS = [
  'Who is currently batting?',
  'Who is bowling now?',
  'What is the current partnership?',
  'Who has the highest strike rate?',
  'What happened in the last 12 balls?',
  'Abhi batting kaun kar raha hai?',
  'Kitne run chahiye?',
  'Partnership kitni hai?',
];

const QUESTION_CATEGORIES: Array<{ label: string; questions: string[] }> = [
  {
    label: 'At the Crease',
    questions: [
      'Who is currently batting?',
      'Who is on strike?',
      'Who is bowling now?',
      'What is the current partnership?',
    ],
  },
  {
    label: 'Leaders',
    questions: [
      'Who is the top scorer?',
      'Who has the highest strike rate?',
      'Who has hit the most sixes?',
      'Who has the best economy?',
    ],
  },
  {
    label: 'Situation & Recent',
    questions: [
      'What happened in the last 12 balls?',
      'What was the last wicket?',
      'Who is likely to win?',
      'How many wickets are left?',
    ],
  },
  {
    label: 'Hinglish',
    questions: [
      'Abhi batting kaun kar raha hai?',
      'Bowling kaun kar raha hai?',
      'Kitne run chahiye?',
      'Partnership kitni hai?',
    ],
  },
];

type VoiceLang = 'en-IN' | 'hi-IN';

export interface AskHistoryItem {
  id: string;
  question: string;
  response: AskResponse;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort?: () => void;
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

function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function AskTheMatchPanel({
  matchId = 'demo',
  embedded = false,
  fullPage = false,
  externalDraft,
  onDraftChange,
  externalHistory,
  onHistoryChange,
}: {
  matchId?: string;
  embedded?: boolean;
  fullPage?: boolean;
  externalDraft?: string;
  onDraftChange?: (val: string) => void;
  externalHistory?: AskHistoryItem[];
  onHistoryChange?: (
    val: AskHistoryItem[] | ((prev: AskHistoryItem[]) => AskHistoryItem[]),
  ) => void;
}) {
  const { user } = useAuth();
  const [localQuestion, setLocalQuestion] = useState('');
  const question = externalDraft !== undefined ? externalDraft : localQuestion;
  const setQuestion = onDraftChange ?? setLocalQuestion;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localHistory, setLocalHistory] = useState<AskHistoryItem[]>([]);
  const history = externalHistory !== undefined ? externalHistory : localHistory;
  const setHistory = onHistoryChange ?? setLocalHistory;
  const [showEvidence, setShowEvidence] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [voiceLang, setVoiceLang] = useState<VoiceLang>('en-IN');
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const cancelledVoiceRef = useRef(false);
  const speechSupported = getSpeechRecognitionCtor() !== null;
  const ttsSupported = isSpeechSynthesisSupported();

  const prevUserIdRef = useRef<string | null>(user?.id ?? null);

  useEffect(() => {
    const prevUserId = prevUserIdRef.current;
    prevUserIdRef.current = user?.id ?? null;
    // Clear history only when transitioning from signed-in to signed-out (not on guest remount).
    if (prevUserId && !user) {
      setHistory([]);
      setShowEvidence(false);
      if (isSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
      setSpeakingId(null);
    }
  }, [user, setHistory]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          if (recognitionRef.current.abort) {
            recognitionRef.current.abort();
          } else {
            recognitionRef.current.stop();
          }
        } catch {
          // ignore cleanup errors
        }
        recognitionRef.current = null;
      }
      if (isSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const result = history[0] ?? null;

  const ask = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setError(null);
    setVoiceNotice(null);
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

  const stopListening = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setListening(false);
  };

  const cancelListening = () => {
    cancelledVoiceRef.current = true;
    try {
      if (recognitionRef.current?.abort) {
        recognitionRef.current.abort();
      } else {
        recognitionRef.current?.stop();
      }
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    setListening(false);
    setVoiceNotice('Voice input cancelled. You can type your question below.');
  };

  const startVoiceAsk = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || listening || loading) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setError('You are offline. Voice input requires connectivity; typed Ask stays available.');
      return;
    }

    try {
      cancelledVoiceRef.current = false;
      const rec = new Ctor();
      rec.lang = voiceLang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      recognitionRef.current = rec;
      setListening(true);
      setError(null);
      setVoiceNotice(
        `Listening (${voiceLang === 'hi-IN' ? 'Hindi' : 'English'}). Edit transcript before sending.`,
      );

      rec.onresult = (event) => {
        if (cancelledVoiceRef.current) return;
        const transcript = event.results[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setQuestion(transcript);
          setVoiceNotice('Transcript ready — review or edit, then press Send.');
        } else {
          setVoiceNotice('No speech detected. Try again or type your question.');
        }
      };

      rec.onerror = (event) => {
        recognitionRef.current = null;
        setListening(false);
        if (cancelledVoiceRef.current) return;
        const code = event?.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setError('Microphone permission denied. Typed Ask remains available.');
        } else {
          setError('Voice input was unavailable. Please type your question.');
        }
        setVoiceNotice(null);
      };

      rec.onend = () => {
        recognitionRef.current = null;
        setListening(false);
      };

      rec.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setError('Voice input could not start in this browser.');
    }
  };

  const toggleSpeakAnswer = (item: AskHistoryItem) => {
    if (!isSpeechSynthesisSupported()) return;
    if (speakingId === item.id) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(item.response.answer);
    utterance.lang = voiceLang;
    utterance.onend = () => setSpeakingId((id) => (id === item.id ? null : id));
    utterance.onerror = () => setSpeakingId(null);
    setSpeakingId(item.id);
    window.speechSynthesis.speak(utterance);
  };

  return (
    <section
      aria-label={fullPage ? 'Ask the match assistant' : undefined}
      aria-labelledby={fullPage ? undefined : 'ask-match-heading'}
      className={embedded ? 'flex flex-col p-4 sm:p-5' : 'kb-card kb-card-pad flex flex-col'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--kb-border)] pb-3">
        {fullPage ? (
          <p className="text-[13px] font-semibold text-[var(--kb-text-secondary)]">
            Suggested English &amp; Hinglish questions
          </p>
        ) : (
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-full bg-[var(--kb-blue-soft)] text-[var(--kb-blue)]">
              <HelpCircle className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="ask-match-heading"
                className="text-[18px] font-bold tracking-[-0.035em] text-[var(--kb-text)]"
              >
                Ask the match
              </h2>
              <p className="text-[12px] text-[var(--kb-text-muted)]">
                English &amp; Hinglish factual Q&amp;A
              </p>
            </div>
          </div>
        )}
        {speechSupported && (
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="ask-voice-lang">
              Voice language
            </label>
            <select
              id="ask-voice-lang"
              value={voiceLang}
              disabled={listening}
              onChange={(e) => setVoiceLang(e.target.value as VoiceLang)}
              className="min-h-[34px] rounded-full border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] px-3 py-1 text-xs font-bold text-[var(--kb-text)]"
            >
              <option value="en-IN">EN</option>
              <option value="hi-IN">HI</option>
            </select>
          </div>
        )}
      </div>

      {fullPage ? (
        <div className="mt-3.5 flex flex-col gap-2.5">
          {QUESTION_CATEGORIES.map((cat) => (
            <div key={cat.label} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className="w-28 shrink-0 text-[11px] font-bold text-[var(--kb-text-muted)]">
                {cat.label}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {cat.questions.map((sq) => (
                  <button
                    key={sq}
                    type="button"
                    disabled={loading}
                    onClick={() => void ask(sq)}
                    className="kb-press rounded-full bg-[var(--kb-surface-elevated)] px-3 py-1.5 text-[12px] font-medium text-[var(--kb-text-secondary)] hover:bg-[var(--kb-blue-soft)] hover:text-[var(--kb-blue)] disabled:opacity-60"
                  >
                    {sq}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3.5 flex flex-wrap gap-1.5">
          {SUGGESTED_QUESTIONS.map((sq) => (
            <button
              key={sq}
              type="button"
              disabled={loading}
              onClick={() => void ask(sq)}
              className="kb-press rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--kb-text-secondary)] hover:border-[var(--kb-blue)]/50 hover:bg-[var(--kb-blue-soft)] hover:text-[var(--kb-blue)] disabled:opacity-60"
            >
              {sq}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-3.5 flex items-center gap-2">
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
          className="h-11 flex-1 rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)] px-3.5 text-xs text-[var(--kb-text)] placeholder:text-[var(--kb-text-muted)]/70 sm:text-sm"
        />
        {speechSupported && !listening && (
          <button
            type="button"
            disabled={loading}
            onClick={startVoiceAsk}
            aria-label="Ask with voice"
            className="kb-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)] text-[var(--kb-text)] hover:border-[var(--kb-blue)] disabled:opacity-60"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {speechSupported && listening && (
          <>
            <button
              type="button"
              onClick={stopListening}
              aria-label="Stop listening"
              className="kb-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]"
            >
              <Square className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={cancelListening}
              aria-label="Cancel voice input"
              className="kb-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--kb-danger)] bg-[var(--kb-danger-soft)] text-[var(--kb-danger)]"
            >
              <MicOff className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        )}
        <button
          type="submit"
          disabled={loading || !question.trim()}
          aria-label="Ask question"
          className="kb-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--kb-accent)] text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>

      {listening && (
        <div
          aria-hidden="true"
          className="mt-2.5 flex items-center gap-1 rounded-lg bg-[var(--kb-accent-soft)] px-3 py-1.5"
        >
          <span className="h-2.5 w-1 animate-pulse rounded-full bg-[var(--kb-accent)]" />
          <span className="h-4 w-1 animate-pulse rounded-full bg-[var(--kb-accent)] [animation-delay:120ms]" />
          <span className="h-3 w-1 animate-pulse rounded-full bg-[var(--kb-accent)] [animation-delay:240ms]" />
          <span className="ml-2 text-[11px] font-semibold text-[var(--kb-accent-text)]">
            Listening…
          </span>
        </div>
      )}

      {voiceNotice && (
        <p role="status" className="mt-2 text-[11px] font-medium text-[var(--kb-accent-text)]">
          {voiceNotice}
        </p>
      )}
      {speechSupported && (
        <p className="mt-1.5 text-[10px] text-[var(--kb-text-muted)]">
          Voice uses your browser&apos;s speech recognition. Krikbuzz Live does not store raw audio.
        </p>
      )}

      {loading && (
        <div className="mt-3.5 flex flex-col gap-2">
          <div className="kb-skeleton h-4 w-2/3 rounded" />
          <div className="kb-skeleton h-4 w-1/2 rounded" />
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-xs font-semibold text-[var(--kb-danger)]">
          {error}
        </p>
      )}

      {!result && !loading && !error && fullPage && (
        <p className="mt-4 rounded-[14px] bg-[var(--kb-surface-elevated)]/70 px-4 py-3 text-xs text-[var(--kb-text-muted)]">
          Pick a prompt above or type any factual question about runs, wickets, sixes, or the last
          over. Every answer includes verifiable evidence refs from the live database.
        </p>
      )}

      {result && (
        <div
          aria-live="polite"
          className="kb-animate-enter mt-4 rounded-xl border border-[var(--kb-blue)]/30 bg-[var(--kb-surface-elevated)] p-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-[11px] font-semibold text-[var(--kb-text-muted)]">
              Q: {result.question}
            </p>
            <div className="flex shrink-0 items-center gap-1">
              {ttsSupported && (
                <button
                  type="button"
                  onClick={() => toggleSpeakAnswer(result)}
                  aria-label={speakingId === result.id ? 'Stop speaking answer' : 'Speak answer'}
                  className="rounded-md p-1 text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-accent)]"
                >
                  {speakingId === result.id ? (
                    <VolumeX className="h-3.5 w-3.5 text-[var(--kb-danger)]" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCopy(result)}
                aria-label="Copy answer"
                className="rounded-md p-1 text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-text)]"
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
                  if (isSpeechSynthesisSupported()) {
                    window.speechSynthesis.cancel();
                  }
                  setSpeakingId(null);
                  setHistory([]);
                  setShowEvidence(false);
                }}
                aria-label="Clear question history"
                className="rounded-md p-1 text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <p className="mt-1.5 text-sm leading-relaxed font-medium text-[var(--kb-text)]">
            {result.response.answer}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md bg-[var(--kb-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--kb-text-muted)] uppercase">
                {result.response.source === 'direct_db'
                  ? 'Direct DB Answer'
                  : result.response.source === 'unsupported'
                    ? 'Unsupported'
                    : result.response.source}
              </span>
              <span
                aria-label={`Answer snapshot: innings ${result.response.evidence.inningsNumber}${
                  result.response.evidence.overs ? `, ${result.response.evidence.overs} overs` : ''
                }, sequence ${result.response.evidence.verifiedThroughSeq}`}
                className="kb-num rounded-md border border-[var(--kb-border)] bg-[var(--kb-surface)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--kb-text-secondary)]"
              >
                {result.response.evidence.isHistorical ? 'Historical' : 'Snapshot'} · I
                {result.response.evidence.inningsNumber}
                {result.response.evidence.overs ? ` · ${result.response.evidence.overs} ov` : ''}
                {result.response.evidence.verifiedThroughSeq > 0
                  ? ` · #${result.response.evidence.verifiedThroughSeq}`
                  : ''}
              </span>
            </div>
            <button
              type="button"
              aria-expanded={showEvidence}
              onClick={() => setShowEvidence((v) => !v)}
              className="inline-flex items-center gap-1 font-bold text-[var(--kb-blue)] hover:underline"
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
            <div className="kb-animate-popover mt-2.5 origin-top border-t border-[var(--kb-border)] pt-2.5 font-mono text-[11px] text-[var(--kb-text-muted)]">
              <p>Tool: {result.response.evidence.toolName}</p>
              <p className="kb-num">Innings: {result.response.evidence.inningsNumber}</p>
              {result.response.evidence.overs && (
                <p className="kb-num">Overs: {result.response.evidence.overs}</p>
              )}
              <p className="kb-num">Snapshot seq: #{result.response.evidence.verifiedThroughSeq}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {result.response.evidence.refs.map((ref) => (
                  <Link
                    key={ref}
                    to={`/matches/${encodeURIComponent(matchId)}/scorecard#section-scorecard`}
                    state={{
                      focusTarget: 'scorecard',
                      evidenceRef: ref,
                      verifiedThroughSeq: result.response.evidence.verifiedThroughSeq,
                    }}
                    className="rounded border border-[var(--kb-border)] bg-[var(--kb-surface)] px-1.5 py-0.5 text-[10px] text-[var(--kb-blue)] hover:underline"
                  >
                    {ref}
                  </Link>
                ))}
              </div>
              <p className="mt-1.5 font-sans text-[10.5px] text-[var(--kb-text-muted)]">
                Opens live scorecard (may include deliveries after #
                {result.response.evidence.verifiedThroughSeq}).
              </p>
            </div>
          )}
        </div>
      )}

      {history.length > 1 && (
        <ul className="mt-auto space-y-1 border-t border-[var(--kb-border)] pt-3 text-[11px] text-[var(--kb-text-muted)]">
          {history.slice(1).map((item) => (
            <li key={item.id} className="truncate">
              <strong className="text-[var(--kb-text-secondary)]">Q:</strong> {item.question}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
