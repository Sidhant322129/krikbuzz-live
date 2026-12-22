# Real-Time Fan Chat & AI Moderation (M5)

## 1. Message Lifecycle

1. Authenticated fan sends `POST /api/matches/:id/chat` with `{ "text": "..." }`.
2. Strict Zod validation trims whitespace, enforces `1–500` chars, rejects unexpected fields.
3. **Atomic sliding-window rate limiter** runs *before* any DB or AI call (`5` messages per rolling `10s` per authenticated `userId`; 6th returns `429` + `Retry-After`).
4. Match existence verified in PostgreSQL (`404` if missing).
5. **Layered moderation pipeline:**
   - **Stage 1 (`local_rule`):** Fast deterministic checks for excessive repetition, threats, obvious English/Hindi/Hinglish abuse, basic leetspeak/zero-width obfuscation, and spam links. Allows normal cricket slang and healthy rivalry.
   - **Stage 2 (`ai`):** Google Gemini (`@google/genai`) structured JSON output validated by `moderationDecisionSchema`. User text is wrapped in `<message>...</message>` tags and treated strictly as untrusted data.
   - **Fail-closed (`provider_unavailable`):** If Gemini times out, returns malformed JSON, hits `429` quota, or the circuit breaker is open, returns `503` — never silently approves unchecked messages.
6. Rejected messages return `422`, are **never** inserted into PostgreSQL, and **never** broadcast.
7. Approved messages are inserted into `chat_messages` (`moderation_status = 'approved'`) and only then broadcast as `chat_message` over the existing `/ws` room.

## 2. WebSocket Isolation & Reconnect Recovery

- `chat_message` is sent via `MatchBroadcaster.broadcastMatchEvent` and **never advances `conn.lastSentSeq`**.
- `FanChatPanel` deduplicates messages by `id`, sorts deterministically by `(createdAt, id)`, and automatically re-fetches `GET /api/matches/:id/chat` whenever `useMatchStream` reports a reconnect (`reconnectCount`).
- All message text is rendered via standard React escaping (no `dangerouslySetInnerHTML`).

## 3. Scaling Limitations

- The current rate limiter is an atomic, bounded in-memory sliding window (`maxKeys: 10,000`) for single-instance deployment; swap behind the `SlidingWindowRateLimiter` interface for Redis-backed rate limiting in G1.
- Fan chat broadcasting is single-instance until Redis Pub/Sub is wired in G1.
