# AI Evaluation & Capacity Report (M6)

## 1. Commentary Capacity Audit (Honest Math)

| Metric | Value |
| --- | --- |
| Simulator interval | `2,500 ms` |
| Expected deliveries / day | `86,400 / 2.5 = 34,560` |
| Requests consumed per AI delivery | `1` (single-delivery generation) |
| Default free-tier Gemini budget (`commentary`) | `3 RPM / 120 RPD` |
| Sustainable genuine AI coverage (unbatched, free tier) | **`~0.35%`** (`120 / 34,560`) |
| Fallback coverage (free tier) | **`~99.65%`** (explicitly labeled `source: "fallback"`) |
| Minimum unbatched provider capacity for 100% AI coverage | `>= 24 RPM` and `>= 34,560 RPD` |
| Minimum batched (6 balls / over) capacity for 100% AI coverage | `>= 4 RPM` and `>= 5,760 RPD` |

**Honest takeaway:** Free-tier Gemini quotas (~`15 RPM / 500 RPD` total across moderation, Ask, and commentary) cannot cover every ball of an always-live 2.5s simulator with genuine AI commentary. Krikbuzz Live never hides this or labels fallback text as AI-generated — every delivery is explicitly tagged `ai` or `fallback` in PostgreSQL, REST, WebSocket, and UI.

## 2. Live Gemini Smoke Checks (Controlled, Key Redacted)

| Feature | Model | Source | Validation | Latency |
| --- | --- | --- | --- | --- |
| Fan Chat Moderation (`"What a brilliant six over cover!"`) | `gemini-3.5-flash-lite` | `ai` | `allowed: true`, `category: "approved"` | `1,343.34 ms` |
| Ball Commentary (`Virat Kohli`, `Mitchell Starc`, `4 runs`) | `gemini-3.5-flash-lite` | `ai` | `status: "generated"`, grounded facts | `1,654 ms` |

## 3. Automated Grounding & Regression Results (Deterministic CI)

- `backend/src/tests/intelligence.test.ts` (**7/7 passed**):
  - Grounded fallback across dot, four, six, wide, no-ball, wicket, free hit.
  - Rejects hallucinated bowling speeds (`152 km/h`) and wicket contradictions → explicit `source: "fallback"`.
  - Separate quota budgets prevent commentary exhaustion from starving moderation or Ask.
  - Single-flight half-open probe in `AiCircuitBreaker`.
  - Deterministic stats: tied top scorers, most wickets, CRR (`15.00`), RRR (`6.76`), boundaries (`5 fours and 2 sixes`), last over (`Over 3: 11 runs and 1 wicket`).
  - Refuses unsupported metrics (bowling speed, winner prediction) and prompt injections (`ignore instructions`, `API key`).
  - `commentary_ready` WebSocket broadcast never advances `conn.lastSentSeq`.

## 4. Five Interview Questions & Model Answers

1. **How do you prevent hallucinations in Ask the Match?**
   The LLM never writes SQL or produces authoritative numbers. Common English/Hinglish questions route deterministically; paraphrased questions use Gemini strictly for **intent classification** validated by `askIntentSchema`. All numbers come from PostgreSQL / the shared scoring engine and are returned with `evidence` metadata (`toolName`, `inningsNumber`, `verifiedThroughSeq`, `refs`).

2. **Why cancel Gemini requests with `AbortController` instead of only `Promise.race`?**
   `Promise.race` lets the caller return early, but the abandoned HTTP socket stays open and still consumes bandwidth and API quota. Passing `abortSignal: controller.signal` into `client.models.generateContent` genuinely cancels the underlying request.

3. **How do you prevent commentary from starving chat moderation or Q&A?**
   `AiQuotaManager` enforces separate per-minute and per-day budgets per workload (`commentary`, `moderation`, `ask`). When commentary hits its cap, it immediately uses explicit `fallback` text while moderation and Ask retain their reserved capacity.

4. **Why does `AiCircuitBreaker` allow only one half-open probe?**
   If cooldown expires under load and 20 requests probe simultaneously, all 20 can fail and hammer a recovering provider. A `probeInFlight` guard allows exactly 1 test request to close or re-open the breaker cleanly.

5. **How do you guarantee slow AI never blocks live cricket deliveries?**
   Commentary runs asynchronously **after** the simulator commits its PostgreSQL transaction and broadcasts the `ball` frame over WebSocket. No database lock is ever held during a Gemini request, and `commentary_ready` is a separate non-ball event that never advances `conn.lastSentSeq`.
