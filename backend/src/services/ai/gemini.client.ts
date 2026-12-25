import { GoogleGenAI } from '@google/genai';
import { AiServiceError } from './ai.errors.js';
import type { AiProvider, AiStructuredRequest, AiStructuredResponse } from './ai.provider.js';

export interface GeminiClientOptions {
  apiKey?: string;
  model: string;
  enabled: boolean;
}

function extractRetryAfterMs(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const msg = err instanceof Error ? err.message : String(err);
  const match = msg.match(/retry[- ]?after[:\s]+(\d+)/i);
  if (match) {
    const secs = Number(match[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1000, 60_000);
  }
  return undefined;
}

function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const status =
    (err as { status?: number; code?: number }).status ?? (err as { code?: number }).code;
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /429|quota|rate limit|resource_exhausted/i.test(msg);
}

/**
 * Backend-only Google Gemini provider using the official @google/genai SDK.
 * Never logs API keys or raw user secrets.
 */
export function createGeminiProvider(options: GeminiClientOptions): AiProvider {
  const isConfigured = Boolean(options.enabled && options.apiKey);
  const client = isConfigured ? new GoogleGenAI({ apiKey: options.apiKey! }) : null;
  let invocations = 0;
  let successes = 0;
  let failures = 0;
  let totalLatencyMs = 0;
  let maxLatencyMs = 0;

  return {
    name: 'gemini',
    model: options.model,
    isConfigured,

    getInvocationStats() {
      return { invocations, successes, failures, totalLatencyMs, maxLatencyMs };
    },

    async generateStructuredJson(request: AiStructuredRequest): Promise<AiStructuredResponse> {
      if (!client || !isConfigured) {
        throw new AiServiceError('AI_DISABLED', 'Gemini AI provider is not configured', false);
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
        const response = await client.models.generateContent({
          model: options.model,
          contents: request.prompt,
          config: {
            systemInstruction: request.systemInstruction,
            responseMimeType: 'application/json',
            ...(request.jsonSchema ? { responseJsonSchema: request.jsonSchema } : {}),
            temperature: 0,
            abortSignal: controller.signal,
          },
        });

        const rawText = response.text ?? '';
        if (!rawText.trim()) {
          throw new AiServiceError('AI_MALFORMED_RESPONSE', 'Empty response from Gemini', false);
        }

        const latencyMs = Number((performance.now() - start).toFixed(2));
        successes += 1;
        totalLatencyMs += latencyMs;
        if (latencyMs > maxLatencyMs) maxLatencyMs = latencyMs;

        return {
          rawText,
          model: options.model,
          latencyMs,
        };
      } catch (err) {
        const latencyMs = Number((performance.now() - start).toFixed(2));
        failures += 1;
        totalLatencyMs += latencyMs;
        if (latencyMs > maxLatencyMs) maxLatencyMs = latencyMs;
        if (err instanceof AiServiceError) throw err;
        if (timedOut || controller.signal.aborted) {
          throw new AiServiceError(
            'AI_TIMEOUT',
            'Gemini request timed out and was cancelled',
            true,
          );
        }
        if (isRateLimitError(err)) {
          throw new AiServiceError(
            'AI_RATE_LIMITED',
            'Gemini quota or rate limit reached',
            true,
            extractRetryAfterMs(err) ?? 5000,
          );
        }
        throw new AiServiceError(
          'AI_PROVIDER_ERROR',
          err instanceof Error ? err.message : 'Gemini provider error',
          true,
        );
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
