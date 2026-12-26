import type { Logger } from '../../utils/logger.js';
import { AiServiceError } from './ai.errors.js';
import {
  AiCircuitBreaker,
  type AiProvider,
  type AiStructuredRequest,
  type AiStructuredResponse,
  type ProviderInvocationStats,
} from './ai.provider.js';
import { consumeAiQuota, type AiQuotaManager, type AiWorkload } from './ai.quota.js';

export type AiRoutingMode = 'primary_only' | 'failover' | 'secondary_only';

export interface ProviderRouterTelemetry {
  readonly routingMode: AiRoutingMode;
  readonly primaryName: string;
  readonly primaryModel: string;
  readonly primaryConfigured: boolean;
  readonly secondaryName: string | null;
  readonly secondaryModel: string | null;
  readonly secondaryConfigured: boolean;
  readonly failovers: number;
  readonly primaryQuotaExhaustions: number;
  readonly secondaryQuotaExhaustions: number;
  readonly primaryStats: ProviderInvocationStats | null;
  readonly secondaryStats: ProviderInvocationStats | null;
}

export interface RoutedAiProvider extends AiProvider {
  getTelemetry(): ProviderRouterTelemetry;
}

export interface CreateRoutedProviderOptions {
  primary: AiProvider;
  secondary?: AiProvider | null;
  routingMode?: AiRoutingMode;
  workload: AiWorkload;
  primaryQuotaManager?: AiQuotaManager;
  secondaryQuotaManager?: AiQuotaManager;
  primaryBreaker?: AiCircuitBreaker;
  secondaryBreaker?: AiCircuitBreaker;
  logger: Logger;
}

/**
 * Configurable commentary provider router with per-provider quotas, independent
 * circuit breakers, and automatic failover.
 *
 * Security rule: wire this ONLY for allowlisted commentary payloads (ball facts).
 * Keep moderation and Ask the Match strictly on the approved primary provider so
 * chat messages, user IDs, and fan questions never leave the authorized boundary.
 */
export function createRoutedAiProvider(options: CreateRoutedProviderOptions): RoutedAiProvider {
  const mode: AiRoutingMode = options.routingMode ?? 'primary_only';
  const secondary = options.secondary ?? null;
  const primaryBreaker = options.primaryBreaker ?? new AiCircuitBreaker();
  const secondaryBreaker = options.secondaryBreaker ?? new AiCircuitBreaker();

  let failovers = 0;
  let primaryQuotaExhaustions = 0;
  let secondaryQuotaExhaustions = 0;

  const canUsePrimary = () => mode !== 'secondary_only' && options.primary.isConfigured;
  const canUseSecondary = () => mode !== 'primary_only' && Boolean(secondary?.isConfigured);

  return {
    name:
      mode === 'secondary_only' && secondary
        ? secondary.name
        : mode === 'failover' && secondary?.isConfigured
          ? `${options.primary.name}->${secondary.name}`
          : options.primary.name,
    model: mode === 'secondary_only' && secondary ? secondary.model : options.primary.model,
    get isConfigured(): boolean {
      return canUsePrimary() || canUseSecondary();
    },

    getInvocationStats(): ProviderInvocationStats {
      const p = options.primary.getInvocationStats?.();
      const s = secondary?.getInvocationStats?.();
      return {
        invocations: (p?.invocations ?? 0) + (s?.invocations ?? 0),
        successes: (p?.successes ?? 0) + (s?.successes ?? 0),
        failures: (p?.failures ?? 0) + (s?.failures ?? 0),
        totalLatencyMs: (p?.totalLatencyMs ?? 0) + (s?.totalLatencyMs ?? 0),
        maxLatencyMs: Math.max(p?.maxLatencyMs ?? 0, s?.maxLatencyMs ?? 0),
      };
    },

    getTelemetry(): ProviderRouterTelemetry {
      return {
        routingMode: mode,
        primaryName: options.primary.name,
        primaryModel: options.primary.model,
        primaryConfigured: options.primary.isConfigured,
        secondaryName: secondary?.name ?? null,
        secondaryModel: secondary?.model ?? null,
        secondaryConfigured: Boolean(secondary?.isConfigured),
        failovers,
        primaryQuotaExhaustions,
        secondaryQuotaExhaustions,
        primaryStats: options.primary.getInvocationStats?.() ?? null,
        secondaryStats: secondary?.getInvocationStats?.() ?? null,
      };
    },

    async generateStructuredJson(request: AiStructuredRequest): Promise<AiStructuredResponse> {
      const attemptOrder: Array<'primary' | 'secondary'> = [];
      if (mode === 'primary_only') {
        if (options.primary.isConfigured) attemptOrder.push('primary');
      } else if (mode === 'secondary_only') {
        if (secondary?.isConfigured) attemptOrder.push('secondary');
      } else {
        if (options.primary.isConfigured) attemptOrder.push('primary');
        if (secondary?.isConfigured) attemptOrder.push('secondary');
      }

      if (attemptOrder.length === 0) {
        throw new AiServiceError('AI_DISABLED', 'No AI provider is configured for routing', false);
      }

      let lastError: AiServiceError | null = null;

      for (let i = 0; i < attemptOrder.length; i++) {
        const slot = attemptOrder[i]!;
        const target = slot === 'primary' ? options.primary : secondary!;
        const breaker = slot === 'primary' ? primaryBreaker : secondaryBreaker;
        const quota =
          slot === 'primary' ? options.primaryQuotaManager : options.secondaryQuotaManager;
        const isFailoverAttempt = i > 0;

        if (isFailoverAttempt) {
          failovers += 1;
        }

        if (!breaker.canRequest()) {
          lastError = new AiServiceError(
            'AI_CIRCUIT_OPEN',
            `Circuit breaker open for provider "${target.name}"`,
            false,
          );
          continue;
        }

        if (quota) {
          const allowed = await consumeAiQuota(quota, options.workload);
          if (!allowed) {
            if (slot === 'primary') primaryQuotaExhaustions += 1;
            else secondaryQuotaExhaustions += 1;
            lastError = new AiServiceError(
              'AI_RATE_LIMITED',
              `Quota exhausted for provider "${target.name}"`,
              false,
            );
            continue;
          }
        }

        try {
          const resp = await target.generateStructuredJson(request);
          breaker.recordSuccess();
          return resp;
        } catch (err) {
          const aiErr =
            err instanceof AiServiceError
              ? err
              : new AiServiceError(
                  'AI_PROVIDER_ERROR',
                  err instanceof Error ? err.message : 'Provider failure',
                  true,
                );
          breaker.recordFailure();
          lastError = aiErr;
          options.logger.warn('Commentary provider attempt failed', {
            provider: target.name,
            slot,
            code: aiErr.code,
            willFailover: i + 1 < attemptOrder.length,
          });
        }
      }

      throw (
        lastError ??
        new AiServiceError('AI_PROVIDER_ERROR', 'All configured AI providers failed', false)
      );
    },
  };
}
