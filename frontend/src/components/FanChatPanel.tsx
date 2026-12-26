import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import {
  CHAT_MAX_LENGTH,
  type BallWsMessage,
  type ChatWsMessage,
  type PublicChatMessage,
  type WsConnectionState,
} from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';
import { ChatApiError, fetchChatHistory, postChatMessage } from '../lib/chat';

interface FanChatPanelProps {
  matchId: string;
  connectionStatus: WsConnectionState;
  reconnectCount: number;
  lastChatMessage: ChatWsMessage | null;
  latestBall?: BallWsMessage | null;
  embedded?: boolean;
  fullPage?: boolean;
  externalDraft?: string;
  onDraftChange?: (val: string) => void;
}

interface ChatEventSeparator {
  seq: number;
  label: string;
  tone: 'wicket' | 'boundary';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function mergeDeduplicated(
  existing: PublicChatMessage[],
  incoming: PublicChatMessage[],
): PublicChatMessage[] {
  const byId = new Map<string, PublicChatMessage>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => {
    const tDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (tDiff !== 0) return tDiff;
    return a.id.localeCompare(b.id);
  });
}

export function FanChatPanel({
  matchId,
  connectionStatus,
  reconnectCount,
  lastChatMessage,
  latestBall,
  embedded = false,
  fullPage = false,
  externalDraft,
  onDraftChange,
}: FanChatPanelProps) {
  const { user, token } = useAuth();
  const [messages, setMessages] = useState<PublicChatMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [localDraft, setLocalDraft] = useState('');
  const draft = externalDraft !== undefined ? externalDraft : localDraft;
  const setDraft = onDraftChange ?? setLocalDraft;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [newWhileScrolledUp, setNewWhileScrolledUp] = useState(0);
  const [recentMoment, setRecentMoment] = useState<ChatEventSeparator | null>(null);
  const [animatedIds, setAnimatedIds] = useState<Set<string>>(() => new Set());
  const isOffline = connectionStatus === 'OFFLINE';
  const seenIdsRef = useRef<Set<string>>(new Set());
  const loadedOnceRef = useRef(false);

  useEffect(() => {
    if (!latestBall || latestBall.matchId !== matchId) return;
    if (latestBall.isWicket) {
      setRecentMoment({
        seq: latestBall.seq,
        label: `WICKET · Over ${latestBall.overNumber}.${latestBall.legalBallCount}`,
        tone: 'wicket',
      });
    } else if (latestBall.boundaryType === 'six' || latestBall.batterRuns === 6) {
      setRecentMoment({
        seq: latestBall.seq,
        label: `SIX · Over ${latestBall.overNumber}.${latestBall.legalBallCount}`,
        tone: 'boundary',
      });
    } else if (latestBall.boundaryType === 'four' || latestBall.batterRuns === 4) {
      setRecentMoment({
        seq: latestBall.seq,
        label: `FOUR · Over ${latestBall.overNumber}.${latestBall.legalBallCount}`,
        tone: 'boundary',
      });
    }
  }, [latestBall, matchId]);

  const listRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    setNewWhileScrolledUp(0);
  }, []);

  const loadLatest = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetchChatHistory(matchId, { limit: 30, signal });
        if (signal?.aborted) return;
        for (const m of res.messages) seenIdsRef.current.add(m.id);
        loadedOnceRef.current = true;
        setMessages((prev) => mergeDeduplicated(prev, res.messages));
        setNextCursor((prev) => prev ?? res.nextCursor);
        setError(null);
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load chat');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [matchId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadLatest(controller.signal);
    return () => controller.abort();
  }, [loadLatest, reconnectCount]);

  useEffect(() => {
    if (!lastChatMessage || lastChatMessage.matchId !== matchId) return;
    const msgId = lastChatMessage.message.id;
    const isNew = loadedOnceRef.current && !seenIdsRef.current.has(msgId);
    seenIdsRef.current.add(msgId);
    if (isNew) {
      setAnimatedIds((prev) => {
        const next = new Set(prev);
        next.add(msgId);
        return next;
      });
    }
    setMessages((prev) => {
      if (prev.some((m) => m.id === msgId)) return prev;
      return mergeDeduplicated(prev, [lastChatMessage.message]);
    });
    if (isNearBottomRef.current) {
      requestAnimationFrame(scrollToBottom);
    } else {
      setNewWhileScrolledUp((n) => n + 1);
    }
  }, [lastChatMessage, matchId, scrollToBottom]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const id = window.setTimeout(() => setCooldownSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [cooldownSeconds]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) setNewWhileScrolledUp(0);
  };

  const handleLoadEarlier = async () => {
    if (!nextCursor || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const res = await fetchChatHistory(matchId, { limit: 30, cursor: nextCursor });
      setMessages((prev) => mergeDeduplicated(res.messages, prev));
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load earlier messages');
    } finally {
      setLoadingEarlier(false);
    }
  };

  const QUICK_REACTIONS = ['SIX!', 'FOUR!', 'WICKET!', 'What a match!'];

  const handleSend = async (overrideText?: string) => {
    const trimmed = (overrideText ?? draft).trim();
    if (!token || !trimmed || sending || cooldownSeconds > 0 || isOffline) return;

    setSending(true);
    setError(null);
    setNotice(null);

    try {
      const res = await postChatMessage(matchId, token, trimmed);
      setMessages((prev) => mergeDeduplicated(prev, [res.message]));
      if (!overrideText) setDraft('');
      setNotice('Message posted.');
      requestAnimationFrame(scrollToBottom);
    } catch (err) {
      if (err instanceof ChatApiError) {
        if (err.status === 429 && err.retryAfterSeconds) {
          setCooldownSeconds(err.retryAfterSeconds);
        }
        setError(err.message);
      } else {
        setError('Could not send message. Please try again.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <section
      aria-label="Live fan chat messages"
      className={
        embedded
          ? 'flex flex-col p-4 sm:p-5'
          : fullPage
            ? 'kb-card kb-card-pad flex min-h-[280px] max-h-[68vh] flex-col'
            : 'kb-card kb-card-pad flex flex-col'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--kb-border)] pb-3">
        {fullPage ? (
          <p className="text-[13px] font-semibold text-[var(--kb-text-secondary)]">
            {messages.length} message{messages.length === 1 ? '' : 's'} loaded · AI-moderated
          </p>
        ) : (
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-full bg-[var(--kb-accent-soft)] text-[var(--kb-accent-text)]">
              <MessageSquare className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="fan-chat-heading"
                className="text-[18px] font-bold tracking-[-0.035em] text-[var(--kb-text)]"
              >
                Fan chat
              </h2>
              <p className="text-[12px] text-[var(--kb-text-muted)]">
                AI-moderated live discussion
              </p>
            </div>
          </div>
        )}
        <span className="rounded-full bg-[var(--kb-surface-elevated)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--kb-text-secondary)] uppercase">
          {connectionStatus}
        </span>
      </div>

      <div aria-live="polite" className="sr-only">
        {notice ?? error ?? ''}
      </div>

      <div
        ref={listRef}
        onScroll={handleScroll}
        className={`kb-scroll mt-2 flex flex-col gap-2 overflow-y-auto pr-1 ${
          fullPage ? 'min-h-[260px] flex-1' : 'max-h-[300px] min-h-[140px]'
        }`}
      >
        {nextCursor && (
          <button
            type="button"
            disabled={loadingEarlier}
            onClick={() => void handleLoadEarlier()}
            className="kb-press mx-auto mb-1 rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] px-3 py-1 text-[11px] font-bold text-[var(--kb-text-muted)] hover:border-[var(--kb-accent)] hover:text-[var(--kb-text)]"
          >
            {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
          </button>
        )}

        {loading && messages.length === 0 ? (
          <div className="flex flex-col gap-2">
            <div className="kb-skeleton h-12 rounded-xl" />
            <div className="kb-skeleton h-12 rounded-xl" />
            <div className="kb-skeleton h-12 rounded-xl" />
          </div>
        ) : messages.length === 0 ? (
          <p className="my-auto text-center text-sm text-[var(--kb-text-muted)]">
            No messages yet. Be the first fan to react to the match!
          </p>
        ) : (
          messages.map((msg) => {
            const isOwn = user?.id === msg.userId;
            const shouldAnimate = animatedIds.has(msg.id);
            return (
              <div
                key={msg.id}
                className={`flex w-fit max-w-[88%] items-start gap-2.5 rounded-[16px] px-3 py-2 text-sm sm:max-w-[78%] ${
                  shouldAnimate ? 'kb-animate-enter' : ''
                } ${isOwn ? 'ml-auto flex-row-reverse bg-[var(--kb-accent-soft)]' : 'mr-auto bg-[var(--kb-surface-elevated)]'}`}
              >
                <span
                  aria-hidden="true"
                  className={`flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    isOwn ? 'bg-[var(--kb-accent)] text-[var(--kb-accent-ink)]' : 'kb-face-blue'
                  }`}
                >
                  {getInitials(msg.displayName)}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <span className="truncate text-xs font-bold text-[var(--kb-text)]">
                      {msg.displayName}
                      {isOwn && (
                        <span className="ml-1.5 rounded-full bg-[var(--kb-accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--kb-accent-ink)]">
                          You
                        </span>
                      )}
                    </span>
                    <span className="kb-num font-mono text-[11px] text-[var(--kb-text-muted)]">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="mt-0.5 break-words text-[13px] leading-relaxed text-[var(--kb-text-secondary)]">
                    {msg.text}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      {recentMoment && (
        <div
          role="separator"
          aria-label={recentMoment.label}
          className={`kb-num mt-2.5 flex items-center justify-center rounded-lg px-3 py-1 text-xs font-bold tracking-wide uppercase ${
            recentMoment.tone === 'wicket'
              ? 'bg-[var(--kb-wicket-soft)] text-[var(--kb-wicket)]'
              : 'bg-[var(--kb-four-soft)] text-[var(--kb-four)]'
          }`}
        >
          {recentMoment.label}
        </div>
      )}

      {newWhileScrolledUp > 0 && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="kb-press mt-2 self-center rounded-full bg-[var(--kb-accent)] px-3.5 py-1.5 text-[11px] font-bold text-[var(--kb-accent-ink)]"
        >
          {newWhileScrolledUp} new message{newWhileScrolledUp > 1 ? 's' : ''} ↓
        </button>
      )}

      {error && (
        <p
          role="alert"
          className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--kb-danger)]"
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      <div className="mt-auto border-t border-[var(--kb-border)] pt-3.5">
        {!user || !token ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--kb-text-muted)]">
              Sign in to join the moderated live fan chat.
            </p>
            <Link
              to="/login"
              className="kb-press inline-flex h-[40px] items-center justify-center rounded-full bg-[var(--kb-accent)] px-4 text-[12px] font-bold text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)]"
            >
              Sign in to chat
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1.5" aria-label="Quick cricket reactions">
              {QUICK_REACTIONS.map((rx) => (
                <button
                  key={rx}
                  type="button"
                  disabled={sending || cooldownSeconds > 0 || isOffline}
                  onClick={() => void handleSend(rx)}
                  className="kb-press rounded-lg border border-[var(--kb-border)] bg-[var(--kb-surface-elevated)] px-2.5 py-1 text-[11px] font-bold text-[var(--kb-text-secondary)] hover:border-[var(--kb-accent)] hover:bg-[var(--kb-accent-soft)] hover:text-[var(--kb-accent)] disabled:opacity-50"
                >
                  {rx}
                </button>
              ))}
            </div>
            <label htmlFor="fan-chat-input" className="sr-only">
              Chat message
            </label>
            <div className="flex items-end gap-2">
              <textarea
                id="fan-chat-input"
                rows={2}
                maxLength={CHAT_MAX_LENGTH}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="React to the match… (Enter to send, Shift+Enter for newline)"
                className="min-h-[44px] flex-1 resize-none rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)] px-3 py-2 text-xs text-[var(--kb-text)] placeholder:text-[var(--kb-text-muted)]/70 sm:text-sm"
              />
              <button
                type="button"
                disabled={sending || cooldownSeconds > 0 || isOffline || !draft.trim()}
                onClick={() => void handleSend()}
                aria-label="Send message"
                className="kb-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--kb-accent)] text-[var(--kb-accent-ink)] hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex items-center justify-between text-[11px] text-[var(--kb-text-muted)]">
              <span>
                {isOffline
                  ? 'Offline — read-only until reconnected'
                  : cooldownSeconds > 0
                    ? `Rate limit: wait ${cooldownSeconds}s`
                    : sending
                      ? 'Moderating & sending…'
                      : 'AI-moderated · English, Hindi & Hinglish'}
              </span>
              <span className="kb-num font-mono">
                {draft.length}/{CHAT_MAX_LENGTH}
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
