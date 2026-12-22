# Async AI Commentary (`M6`)

## Architecture & Guarantees

- **Non-blocking:** Commentary generation runs asynchronously *after* the simulator transaction commits and the live `ball` frame is broadcast. Gemini latency never delays live deliveries or holds DB locks.
- **Persistent provenance:** Reuses `ball_commentary` (`UNIQUE(ball_id)`) storing `status` (`generated` / `fallback`), `source` (`ai` / `fallback`), `model_name`, and `error_code`.
- **Quota reality:** At `2500 ms` per ball, a 24-hour simulator generates ~`34,560` deliveries/day. Free-tier Gemini limits (~`15 RPM`, ~`500 RPD`) cannot cover every ball with AI. `AiQuotaManager` allocates separate per-workload budgets (`commentary: 3 RPM / 120 RPD`, `ask: 5 RPM / 160 RPD`, `moderation: 7 RPM / 220 RPD`) so commentary never starves chat moderation or Ask the Match.
- **Explicit fallback:** When quota is exhausted, circuit breaker is open, timeout cancels the request (`AbortController`), or generated output contains hallucinated speeds/weather/crowd or contradicts wicket state, Krikbuzz Live publishes deterministic grounded commentary explicitly labeled `source: "fallback"`.
- **WebSocket cursor isolation:** `commentary_ready` broadcasts post-commit without advancing `conn.lastSentSeq`.
