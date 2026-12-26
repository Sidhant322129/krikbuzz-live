# Async AI Commentary (`M6`)

## Architecture & Guarantees

- **Non-blocking:** Commentary generation runs asynchronously *after* the simulator transaction commits and the live `ball` frame is broadcast. Gemini latency never delays live deliveries or holds DB locks.
- **Persistent provenance:** Reuses `ball_commentary` (`UNIQUE(ball_id)`) storing `status` (`generated` / `fallback`), `source` (`ai` / `fallback`), `model_name`, and `error_code`.
- **Quota reality & 3-provider failover:** At `2500 ms` per ball, a 24-hour simulator generates `34,560` deliveries/day (`5,760` batches/day at `batchSize=6`, lower bound before retries/partial flushes).
  - **Gemini free tier (`120 RPD` commentary budget):** max `~2.08%` daily coverage (`720` balls/day) while reserving capacity for moderation (`200–220 RPD`), Ask (`140–160 RPD`), and summaries (`40 RPD`).
  - **Groq / OpenAI-compatible (optional 2nd slot, `AI_SECONDARY_*`):** disabled until credentials are supplied; routes strictly allowlisted ball facts.
  - **Cloudflare Workers AI** uses a separate budget for the third provider. See the experiment below.
  - **Prompt and validation.** Only allowlisted delivery facts are sent. The model must omit over labels. Rejecting an invented over, score or free hit is safer than inferring corrections. A completely unusable response advances to the next available provider. When only some lines fail validation, the good lines survive and the rest use fallback. No extra partial-batch retry is needed.
- **Explicit fallback:** When all enabled providers hit quota/neuron caps, circuit breakers, timeouts, or factual validation rejects a line (e.g., hallucinated speed/weather/crowd or contradicted wicket), Krikbuzz Live publishes deterministic grounded commentary explicitly labeled `source: "fallback"`.
- **WebSocket cursor isolation:** `commentary_ready` broadcasts post-commit without advancing `conn.lastSentSeq`.

## Reproduce the Cloudflare check

Run from the repository root with Node 22 or later. Keep account credentials only in the private backend environment. Leave Workers on the Free plan. Do not enable paid billing or prepaid AI Gateway credits.

1. Run `npm run build`, then `npm run ai:cloudflare:preflight -- --self-test` and `npm run ai:preflight -- --self-test`. Both self-tests are offline.
2. Run `npm run ai:preflight` to inspect routing and theoretical capacity without making a provider request. It uses a historical sample for Granite with batch size six.
3. To test credentials once, run `npm run ai:cloudflare:preflight`. This explicitly invokes the Workers AI REST API even when the worker is disabled. It uses six synthetic deliveries, one request, zero retries and the configured timeout. The standalone probe is outside the running application's Redis counters and consumes account quota. Allow room for it in the safety margin. Missing credentials send zero requests.
4. Verify `authOk`, `schemaValid`, `acceptedCount`, `usage.usageSource`, `latencyMs` and `errorCodes`. A partial result requires reviewing rejected lines. Only reported token counts measure usage. The script does not log raw responses.
5. In a private backend environment, keep the working Gemini and Groq variables, Redis URL and shared prefix. Use the existing credentials for `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. Suggested non-secret settings for this workload follow.

```dotenv
AI_ENABLED=true
AI_ROUTING_MODE=failover
AI_SECONDARY_ENABLED=true
CLOUDFLARE_AI_ENABLED=true
CLOUDFLARE_AI_MODEL=@cf/ibm-granite/granite-4.0-h-micro
CLOUDFLARE_AI_RPM=6
CLOUDFLARE_AI_RPD=6000
CLOUDFLARE_MAX_NEURONS_PER_DAY=8500
CLOUDFLARE_INPUT_NEURONS_PER_1M=1542
CLOUDFLARE_OUTPUT_NEURONS_PER_1M=10158
CLOUDFLARE_MAX_OUTPUT_TOKENS=320
CLOUDFLARE_AI_TIMEOUT_MS=10000
```

Check `GET /api/health/status` on the target instance. Under `ai`, verify `router.chain`, `cloudflare.configured`, `cloudflare.sharedQuotaUnavailable` and `cloudflare.distributedNeuronQuota`. A configured backup may have zero calls while an earlier provider works. API successes count transport responses. `cloudflare.persistedAiLines` counts accepted Cloudflare lines actually saved by this worker. `actualAiCoveragePct` is a running worker metric including pending work. Use a fixed database window for whole-deployment coverage. Roll back by setting `CLOUDFLARE_AI_ENABLED=false` with failover still enabled to retain Groq. Keep the model and token rates synchronized.

## Capacity experiment

On 26 December 2026, the owner ran two live Granite probes from the local project. Both used the same six synthetic deliveries and the `keyed-v2` format. Each returned six accepted lines with 163 input tokens and 100 output tokens. The 4,200 RPD configuration took 5,135.87 ms and the 6,000 RPD configuration took 6,277.79 ms. The cap affects the projection. These timings do not establish a latency trend.

At the [Granite rates](https://developers.cloudflare.com/workers-ai/platform/pricing/), (163 × 1,542 + 100 × 10,158) / 1,000,000 gives 1.267146 estimated neurons per batch. The ledger rounds up to 1.268. A full day at one delivery every 2.5 seconds needs 34,560 deliveries, or 5,760 full batches at four requests per minute. If Cloudflare handled every full batch at the observed cost, the ledger would charge 7,303.68 neurons against the 8,500 limit.

| Cloudflare scenario | Deliveries | Share of a full day |
| --- | ---: | ---: |
| 4,200 requests, six accepted per batch | 25,200 | 72.92% |
| 6,000 request cap, 5,760 full batches, six accepted each | 34,560 | 100% |
| Same workload, five accepted each | 28,800 | 83.33% |

The previous array prompt used 342 input and 147 output tokens and passed five of six lines. That cost limited the budget to 4,205 requests. Adding 120 Gemini requests gave the old 75.09% attempted estimate. The offline planner retains that sample as a regression test. It uses the latest keyed sample only for this model and batch size.

The forecast assumes full batches, stable token usage and no retries or failures. For measured production coverage, count distinct committed deliveries in a fixed interval and divide the number with persisted AI commentary by that total. Report pending, missing and fallback rows separately. A short worker snapshot cannot establish daily coverage. The owner's 26 December Render snapshot at 15:43:09 UTC showed Cloudflare disabled, 416 fallbacks and zero generated lines.

Redis atomically reserves the full output allowance plus a conservative input estimate. Only reported usage releases unused capacity. A failed or unmeasured call keeps its reservation. Individual instances skip Cloudflare during shared quota failures. With no Redis URL the local budget resets on restart. Use one durable Redis namespace across all instances and check account usage separately. Other applications, lost Redis data or pricing changes can invalidate a local estimate. Cloudflare's Free plan enforces the account limit.

## Cloudflare batch format verification

The 26 December follow-up probe authenticated in 9,452.35 ms including inference. Workers AI reported 316 input and 88 output tokens. The validator saw one contradictory wicket and five missing entries. Zero of six were usable. The 1.381176 estimated neurons paid for an incomplete batch cannot establish the cost of six valid calls.

For Cloudflare batches, the server now labels each delivery b1 through bN and asks for a flat JSON object with all N properties required. The prompt names each outcome explicitly. Only the server maps the keys to the stored sequence numbers. The other providers keep their existing wire format. The [Workers AI JSON mode guide](https://developers.cloudflare.com/workers-ai/features/json-mode/) warns that generation can still fail. Check every line before storage, keep partial failures labeled as fallback and account for all reported usage.

After building, run the offline self-test and then one live preflight. Check for `batchFormat=keyed-v2`, six returned fields, six accepted lines, an empty error list and a PASS. A failed or incomplete response gives no daily projection. Even a passing probe tests one sample only. Check persisted line counts across multiple batches before reporting sustained coverage.
