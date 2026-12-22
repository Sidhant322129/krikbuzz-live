import type { ModerationDecision } from '@krikbuzz/shared';

export interface AiStructuredRequest {
  readonly systemInstruction: string;
  readonly prompt: string;
  readonly timeoutMs: number;
  readonly jsonSchema?: Record<string, unknown>;
}

export interface AiStructuredResponse {
  readonly rawText: string;
  readonly model: string;
  readonly latencyMs: number;
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  readonly isConfigured: boolean;
  generateStructuredJson(request: AiStructuredRequest): Promise<AiStructuredResponse>;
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
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 5;
    this.cooldownMs = options.cooldownMs ?? 30_000;
  }

  canRequest(now: number = Date.now()): boolean {
    if (this.openedAt === null) return true;
    if (now - this.openedAt >= this.cooldownMs) {
      // Half-open probe allowed
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = null;
  }

  recordFailure(now: number = Date.now()): boolean {
    this.failures += 1;
    if (this.failures >= this.failureThreshold && this.openedAt === null) {
      this.openedAt = now;
      return true;
    }
    return false;
  }

  isOpen(now: number = Date.now()): boolean {
    return !this.canRequest(now);
  }
}

export interface ModerationResult {
  readonly decision: ModerationDecision;
  readonly source: 'ai' | 'local_rule' | 'provider_unavailable';
  readonly model: string | null;
  readonly latencyMs: number;
  readonly retryAfterMs?: number;
}
