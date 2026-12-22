# Grounded Ask the Match (`M6`)

## Zero-Hallucination Pipeline

```text
User Question
  → Strict Zod Validation (2–240 chars)
  → Prompt-Injection & Unsupported-Metric Filter
  → Deterministic Allowlisted Intent Classifier
  → Verified PostgreSQL / Engine Snapshot Scoped to (matchId, cycleId, inningsNumber, lastSeq)
  → Pure Deterministic Answer Assembly (every number from DB/engine, zero LLM math)
  → Evidence Metadata Attached ({ matchId, cycleId, inningsNumber, verifiedThroughSeq, toolName, refs })
```

## Security & Hallucination Defenses

- The LLM **never** writes SQL, queries arbitrary tables, or invents numerical statistics.
- **Prompt injections** (`ignore instructions`, `reveal API key`, `database_url`, SQL keywords) are refused cleanly without exposing secrets.
- **Unsupported questions** (bowling speed, weather, pitch conditions, predicting winners, crowd attendance) return honest unavailable explanations.
- **Extras** are never attributed to batter runs.
- **Ties** for top scorer or most wickets list all tied players explicitly.
- **Caching** keys by `(matchId, cycleId, lastSeq, normalizedQuestion)` with in-flight deduplication — automatically invalidates on the next delivery (`lastSeq + 1`).
