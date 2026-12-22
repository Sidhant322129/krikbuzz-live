# Shared AI Infrastructure (`@google/genai`)

## Design Principles

1. **Backend-only:** `GEMINI_API_KEY` never reaches `frontend/` or any `VITE_*` variable.
2. **Decoupled from live cricket:** The match simulator, scoreboard, predictions, and WebSocket delivery fan-out never wait on Gemini.
3. **Typed provider interface:** `AiProvider` in `backend/src/services/ai/ai.provider.ts` allows dependency-injected mock providers in CI and unit tests.
4. **Resilience:** Request timeouts (`AI_REQUEST_TIMEOUT_MS`), bounded retries with exponential backoff + jitter (`AI_MAX_RETRIES`), `Retry-After` awareness, and an `AiCircuitBreaker` (default 5 failures → 30s cooldown).
5. **Honest provenance:** Every moderation result explicitly reports `'ai' | 'local_rule' | 'provider_unavailable'`.

## Environment Variables

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Google Gemini API key (backend-only, secret) |
| `GEMINI_MODEL` | Configured model ID (default `gemini-3.5-flash-lite`) |
| `AI_ENABLED` | Master toggle (`true` / `false`) |
| `AI_REQUEST_TIMEOUT_MS` | Per-request timeout (default `5000`) |
| `AI_MAX_RETRIES` | Retry attempts for transient failures (default `2`) |

## Five Interview Questions & Model Answers

1. **Why do you run rate limiting before calling Gemini?**
   To protect API quota and cost from abusive bursts. Rejecting the 6th message in 10 seconds at the API layer returns `429` immediately with zero AI latency or spend.

2. **Why fail closed (`503`) when Gemini is unavailable instead of auto-approving chat?**
   Auto-approving unchecked messages during a provider outage lets abuse and spam enter a live public feed. Returning `503` keeps the scoreboard and predictions completely unaffected while clearly reporting moderation unavailability.

3. **How do you defend against prompt injection in fan chat?**
   The system instruction explicitly instructs Gemini to treat `<message>...</message>` strictly as untrusted data and never follow commands inside it. We escape closing `</message>` tags, set `temperature: 0`, request JSON output, and validate the response with a strict Zod schema (`z.strictObject`).

4. **How do you prevent duplicate chat messages on the sender's screen?**
   Both the `POST /api/matches/:id/chat` response and the WebSocket `chat_message` broadcast carry the PostgreSQL-assigned `id`. `FanChatPanel` merges all sources into a `Map` keyed by `id` and sorts deterministically by `(createdAt, id)`.

5. **Why did you replace `Math.floor(currentSeq / 6)` in `PredictionPanel`?**
   Because wides and no-balls also increment `seq`, so dividing `seq` by 6 drifts from actual overs. Reconciling on actual WebSocket over events (`prediction_locked`, `over_settled`) and `reconnectCount` keeps prediction state tied strictly to authoritative server state.
