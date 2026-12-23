import { useEffect, useRef, useState, type FormEvent } from 'react';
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
  Square,
  Trash2,
  Volume2,
  VolumeX,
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

type VoiceLang = 'en-IN' | 'hi-IN';

interface AskHistoryItem {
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

export function AskTheMatchPanel({ matchId = 'demo' }: { matchId?: string }) {
  const { user } = useAuth();
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<AskHistoryItem[]>([]);
  const [showEvidence, setShowEvidence] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Voice Ask (B3) state — explicit user initiation, editable transcript confirmation, optional TTS.
  const [voiceLang, setVoiceLang] = useState<VoiceLang>('en-IN');
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const cancelledVoiceRef = useRef(false);
  const speechSupported = getSpeechRecognitionCtor() !== null;
  const ttsSupported = isSpeechSynthesisSupported();

  // Clear scoped Q&A history on logout so another user session never inherits it.
  useEffect(() => {
    if (!user) {
      setHistory([]);
      setShowEvidence(false);
      if (isSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
      setSpeakingId(null);
    }
  }, [user]);

  // Clean up speech recognition and synthesis on unmount / navigation.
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
          // Place transcript in the editable input so the user confirms before submitting.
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
        <div className="flex items-center gap-2">
          {speechSupported && (
            <label className="sr-only" htmlFor="ask-voice-lang">
              Voice language
            </label>
          )}
          {speechSupported && (
            <select
              id="ask-voice-lang"
              value={voiceLang}
              disabled={listening}
              onChange={(e) => setVoiceLang(e.target.value as VoiceLang)}
              className="rounded-full border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] px-2.5 py-1 text-[10px] font-semibold text-[var(--kb-text)]"
            >
              <option value="en-IN">EN</option>
              <option value="hi-IN">HI</option>
            </select>
          )}
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--kb-accent-soft)] px-2.5 py-1 text-[10px] font-semibold text-[var(--kb-accent)] uppercase">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            Verified DB Stats
          </span>
        </div>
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
        {speechSupported && !listening && (
          <button
            type="button"
            disabled={loading}
            onClick={startVoiceAsk}
            aria-label="Ask with voice"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text)] transition-colors hover:border-[var(--kb-accent)] disabled:opacity-60"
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
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]"
            >
              <Square className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={cancelListening}
              aria-label="Cancel voice input"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--kb-danger)] bg-[var(--kb-danger-soft)] text-[var(--kb-danger)]"
            >
              <MicOff className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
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

      {voiceNotice && (
        <p role="status" className="mt-2 text-[11px] font-medium text-[var(--kb-accent)]">
          {voiceNotice}
        </p>
      )}
      {speechSupported && (
        <p className="mt-1.5 text-[10px] text-[var(--kb-text-muted)]">
          Voice uses your browser&apos;s speech recognition. Krikbuzz Live does not store raw audio.
        </p>
      )}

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
              {ttsSupported && (
                <button
                  type="button"
                  onClick={() => toggleSpeakAnswer(result)}
                  aria-label={speakingId === result.id ? 'Stop speaking answer' : 'Speak answer'}
                  className="rounded p-1 text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-accent)]"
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
                  if (isSpeechSynthesisSupported()) {
                    window.speechSynthesis.cancel();
                  }
                  setSpeakingId(null);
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
