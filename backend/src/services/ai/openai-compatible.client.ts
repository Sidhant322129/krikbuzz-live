import { AiServiceError } from './ai.errors.js';
import type {
  AiProvider,
  AiStructuredRequest,
  AiStructuredResponse,
  ProviderInvocationStats,
} from './ai.provider.js';

export interface OpenAiCompatibleClientOptions {
  /** Human-readable provider identifier (no secrets). */
  name?: string;
  /** Explicit base URL (e.g. https://api.groq.com/openai/v1) or full /chat/completions URL. */
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  enabled: boolean;
  /** Allow plain HTTP strictly for loopback test stubs (127.0.0.1 / localhost / ::1). */
  allowLoopbackHttp?: boolean;
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
}

/**
 * Validates and normalizes the secondary compatible endpoint URL.
 * Rejects non-HTTPS endpoints except explicit loopback hosts when allowLoopbackHttp is true.
 * Never embeds credentials in the URL.
 */
export function resolveCompatibleChatCompletionsUrl(
  rawBaseUrl: string,
  allowLoopbackHttp = false,
): string {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl.trim());
  } catch {
    throw new Error('AI_SECONDARY_BASE_URL is not a valid URL');
  }
  if (parsed.username || parsed.password) {
    throw new Error('AI_SECONDARY_BASE_URL must not contain embedded credentials');
  }
  if (parsed.protocol === 'https:') {
    // Verified HTTPS endpoint allowed.
  } else if (parsed.protocol === 'http:' && allowLoopbackHttp && isLoopbackHost(parsed.hostname)) {
    // Loopback test stub only.
  } else {
    throw new Error('AI_SECONDARY_BASE_URL must use HTTPS');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = cleanPath.endsWith('/chat/completions')
    ? cleanPath
    : `${cleanPath}/chat/completions`;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function extractRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const secs = Number(headerVal.trim());
  if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1000, 60_000);
  return undefined;
}

/**
 * Optional, disabled-by-default secondary LLM adapter implementing the standard
 * OpenAI-compatible Chat Completions JSON API over Node.js native fetch.
 * - Intended STRICTLY for allowlisted ball-fact commentary (never chat/PII/questions).
 * - Uses redirect: 'error', verified TLS, AbortController timeouts, and backend-only Bearer key.
 * - Never logs API keys or raw authorization headers.
 */
export function createOpenAiCompatibleProvider(options: OpenAiCompatibleClientOptions): AiProvider {
  const providerName = options.name?.trim() || 'openai_compatible';
  const model = options.model?.trim() || '';
  let endpointUrl: string | null = null;

  if (options.enabled && options.baseUrl && options.apiKey && model) {
    endpointUrl = resolveCompatibleChatCompletionsUrl(
      options.baseUrl,
      Boolean(options.allowLoopbackHttp),
    );
  }

  const isConfigured = Boolean(endpointUrl && options.apiKey && model);
  let invocations = 0;
  let successes = 0;
  let failures = 0;
  let totalLatencyMs = 0;
  let maxLatencyMs = 0;

  return {
    name: providerName,
    model: model || 'unconfigured',
    isConfigured,

    getInvocationStats(): ProviderInvocationStats {
      return { invocations, successes, failures, totalLatencyMs, maxLatencyMs };
    },

    async generateStructuredJson(request: AiStructuredRequest): Promise<AiStructuredResponse> {
      if (!isConfigured || !endpointUrl || !options.apiKey) {
        throw new AiServiceError(
          'AI_DISABLED',
          `Secondary provider "${providerName}" is not configured`,
          false,
        );
      }

      invocations += 1;
      const start = performance.now();
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, request.timeoutMs);
      timer.unref?.();

      try {
        const res = await fetch(endpointUrl, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: request.systemInstruction },
              { role: 'user', content: request.prompt },
            ],
          }),
          signal: controller.signal,
        });

        const latencyMs = Number((performance.now() - start).toFixed(2));
        totalLatencyMs += latencyMs;
        if (latencyMs > maxLatencyMs) maxLatencyMs = latencyMs;

        if (res.status === 429) {
          failures += 1;
          throw new AiServiceError(
            'AI_RATE_LIMITED',
            `Secondary provider "${providerName}" returned HTTP 429`,
            true,
            extractRetryAfterMs(res.headers.get('retry-after')) ?? 5000,
          );
        }

        if (res.status >= 500) {
          failures += 1;
          throw new AiServiceError(
            'AI_PROVIDER_ERROR',
            `Secondary provider "${providerName}" returned HTTP ${res.status}`,
            true,
          );
        }

        if (!res.ok) {
          failures += 1;
          throw new AiServiceError(
            'AI_PROVIDER_ERROR',
            `Secondary provider "${providerName}" returned HTTP ${res.status}`,
            false,
          );
        }

        const body = (await res.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>;
          model?: string;
        };
        const rawText = body?.choices?.[0]?.message?.content ?? '';
        if (typeof rawText !== 'string' || !rawText.trim()) {
          failures += 1;
          throw new AiServiceError(
            'AI_MALFORMED_RESPONSE',
            `Empty JSON content from secondary provider "${providerName}"`,
            false,
          );
        }

        successes += 1;
        return {
          rawText,
          model: `${providerName}:${typeof body.model === 'string' && body.model ? body.model : model}`,
          latencyMs,
        };
      } catch (err) {
        if (err instanceof AiServiceError) throw err;
        const latencyMs = Number((performance.now() - start).toFixed(2));
        failures += 1;
        totalLatencyMs += latencyMs;
        if (latencyMs > maxLatencyMs) maxLatencyMs = latencyMs;
        if (timedOut || controller.signal.aborted) {
          throw new AiServiceError(
            'AI_TIMEOUT',
            `Secondary provider "${providerName}" timed out and was cancelled`,
            true,
          );
        }
        throw new AiServiceError(
          'AI_PROVIDER_ERROR',
          err instanceof Error ? err.message : `Secondary provider "${providerName}" error`,
          true,
        );
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
