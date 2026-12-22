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

  return {
    name: 'gemini',
    model: options.model,
    isConfigured,

    async generateStructuredJson(request: AiStructuredRequest): Promise<AiStructuredResponse> {
      if (!client || !isConfigured) {
        throw new AiServiceError('AI_DISABLED', 'Gemini AI provider is not configured', false);
      }

      const start = performance.now();
      let timer: NodeJS.Timeout | undefined;

      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new AiServiceError('AI_TIMEOUT', 'Gemini request timed out', true));
        }, request.timeoutMs);
        timer.unref?.();
      });

      try {
        const callPromise = client.models.generateContent({
          model: options.model,
          contents: request.prompt,
          config: {
            systemInstruction: request.systemInstruction,
            responseMimeType: 'application/json',
            temperature: 0,
          },
        });

        const response = await Promise.race([callPromise, timeoutPromise]);
        const rawText = response.text ?? '';
        if (!rawText.trim()) {
          throw new AiServiceError('AI_MALFORMED_RESPONSE', 'Empty response from Gemini', false);
        }

        return {
          rawText,
          model: options.model,
          latencyMs: Number((performance.now() - start).toFixed(2)),
        };
      } catch (err) {
        if (err instanceof AiServiceError) throw err;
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
        if (timer) clearTimeout(timer);
      }
    },
  };
}
