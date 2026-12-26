import type { CommentaryContext } from './commentary.service.js';
import type { ModerationDecision } from '@krikbuzz/shared';

export interface AiStructuredRequest {
  readonly systemInstruction: string;
  readonly prompt: string;
  readonly timeoutMs: number;
  /** Local check only. Never transmitted to a model. */
  readonly isUsable?: (value: unknown) => boolean;
  /** Optional local context for providers with a keyed commentary format. */
  readonly commentaryBatch?: readonly CommentaryContext[];
  readonly jsonSchema?: Record<string, unknown>;
}

export interface AiTokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly estimatedNeurons: number;
  readonly usageSource: 'reported' | 'estimated';
}

export interface AiStructuredResponse {
  readonly rawText: string;
  readonly model: string;
  readonly latencyMs: number;
  readonly usage?: AiTokenUsage;
  readonly responseChars?: number;
}

export interface ProviderInvocationStats {
  invocations: number;
  successes: number;
  failures: number;
  totalLatencyMs: number;
  maxLatencyMs: number;
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  readonly isConfigured: boolean;
  generateStructuredJson(request: AiStructuredRequest): Promise<AiStructuredResponse>;
  getInvocationStats?(): ProviderInvocationStats;
}

export interface AiMetricsSnapshot {
  totalRequests: number;
  failedRequests: number;
  circuitOpenCount: number;
  lastLatencyMs: number | null;
}

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  cooldownMs?: number;
}

export class AiCircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;
  private probeInFlight = false;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 5;
    this.cooldownMs = options.cooldownMs ?? 30_000;
  }

  canRequest(now: number = Date.now()): boolean {
    if (this.openedAt === null) return true;
    if (now - this.openedAt >= this.cooldownMs) {
      // Allow exactly ONE concurrent half-open probe to prevent thundering herd.
      if (this.probeInFlight) return false;
      this.probeInFlight = true;
      return true;
    }
    return false;
  }

  cancelProbe(): void {
    this.probeInFlight = false;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = null;
    this.probeInFlight = false;
  }

  recordFailure(now: number = Date.now()): boolean {
    this.failures += 1;
    this.probeInFlight = false;
    if (this.failures >= this.failureThreshold) {
      const wasOpen = this.openedAt !== null;
      this.openedAt = now;
      return !wasOpen;
    }
    return false;
  }

  isOpen(now: number = Date.now()): boolean {
    if (this.openedAt === null) return false;
    return now - this.openedAt < this.cooldownMs;
  }
}

export interface ModerationResult {
  readonly decision: ModerationDecision;
  readonly source: 'ai' | 'local_rule' | 'provider_unavailable';
  readonly model: string | null;
  readonly latencyMs: number;
  readonly retryAfterMs?: number;
}
