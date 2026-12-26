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
import type { CloudflareNeuronBudget } from './cloudflare.budget.js';
import type { CloudflareUsageStats } from './cloudflare.client.js';

export type AiRoutingMode = 'primary_only' | 'failover' | 'secondary_only' | 'cloudflare_only';

interface UsageAwareProvider extends AiProvider {
  getUsageStats?(): CloudflareUsageStats;
  estimateRequestNeurons?(request: AiStructuredRequest): number;
}

export interface CloudflareRouterTelemetry {
  readonly usedToday: number;
  readonly maxPerDay: number;
  readonly remainingToday: number;
  readonly isDistributed: boolean;
  readonly utcDay: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly estimatedNeurons: number;
  readonly usageReportedResponses: number;
  readonly usageEstimatedResponses: number;
}

export interface ProviderRouterTelemetry {
  readonly routingMode: AiRoutingMode;
  readonly chain: string[];
  readonly lastUsedProvider: string | null;
  readonly primaryName: string;
  readonly primaryModel: string;
  readonly primaryConfigured: boolean;
  readonly secondaryName: string | null;
  readonly secondaryModel: string | null;
  readonly secondaryConfigured: boolean;
  readonly tertiaryName: string | null;
  readonly tertiaryModel: string | null;
  readonly tertiaryConfigured: boolean;
  readonly failovers: number;
  readonly primaryQuotaExhaustions: number;
  readonly secondaryQuotaExhaustions: number;
  readonly tertiaryQuotaExhaustions: number;
  readonly tertiaryNeuronExhaustions: number;
  readonly primaryStats: ProviderInvocationStats | null;
  readonly secondaryStats: ProviderInvocationStats | null;
  readonly tertiaryStats: ProviderInvocationStats | null;
  readonly cloudflareNeurons: CloudflareRouterTelemetry | null;
}

export interface RoutedAiProvider extends AiProvider {
  getTelemetry(): ProviderRouterTelemetry;
}

export interface CreateRoutedProviderOptions {
  primary: AiProvider;
  secondary?: AiProvider | null;
  tertiary?: UsageAwareProvider | null;
  routingMode?: AiRoutingMode;
  workload: AiWorkload;
  primaryQuotaManager?: AiQuotaManager;
  secondaryQuotaManager?: AiQuotaManager;
  tertiaryQuotaManager?: AiQuotaManager;
  tertiaryNeuronBudget?: CloudflareNeuronBudget | null;
  tertiaryTimeoutMs?: number;
  primaryBreaker?: AiCircuitBreaker;
  secondaryBreaker?: AiCircuitBreaker;
  tertiaryBreaker?: AiCircuitBreaker;
  logger: Logger;
}

type ProviderSlot = 'primary' | 'secondary' | 'tertiary';

/**
 * Configurable multi-provider commentary router with independent per-provider quotas,
 * Cloudflare daily neuron budget accounting, circuit breakers, and automatic failover.
 *
 * Failover chain when routingMode='failover':
 *   primary (Gemini) -> secondary (Groq / OpenAI-compatible) -> tertiary (Cloudflare Workers AI)
 *
 * Security rule: wire this ONLY for allowlisted commentary payloads (ball facts).
 * Keep moderation, Ask the Match, and innings summaries strictly on Gemini.
 */
export function createRoutedAiProvider(options: CreateRoutedProviderOptions): RoutedAiProvider {
  const mode: AiRoutingMode = options.routingMode ?? 'primary_only';
  const secondary = options.secondary ?? null;
  const tertiary = options.tertiary ?? null;
  const primaryBreaker = options.primaryBreaker ?? new AiCircuitBreaker();
  const secondaryBreaker = options.secondaryBreaker ?? new AiCircuitBreaker();
  const tertiaryBreaker = options.tertiaryBreaker ?? new AiCircuitBreaker();

  let failovers = 0;
  let primaryQuotaExhaustions = 0;
  let secondaryQuotaExhaustions = 0;
  let tertiaryQuotaExhaustions = 0;
  let tertiaryNeuronExhaustions = 0;
  let lastUsedProvider: string | null = null;

  const getAttemptOrder = (): ProviderSlot[] => {
    const order: ProviderSlot[] = [];
    if (mode === 'primary_only') {
      if (options.primary.isConfigured) order.push('primary');
    } else if (mode === 'secondary_only') {
      if (secondary?.isConfigured) order.push('secondary');
    } else if (mode === 'cloudflare_only') {
      if (tertiary?.isConfigured) order.push('tertiary');
    } else {
      if (options.primary.isConfigured) order.push('primary');
      if (secondary?.isConfigured) order.push('secondary');
      if (tertiary?.isConfigured) order.push('tertiary');
    }
    return order;
  };

  const slotProvider = (slot: ProviderSlot): UsageAwareProvider =>
    slot === 'primary' ? options.primary : slot === 'secondary' ? secondary! : tertiary!;

  const slotBreaker = (slot: ProviderSlot): AiCircuitBreaker =>
    slot === 'primary' ? primaryBreaker : slot === 'secondary' ? secondaryBreaker : tertiaryBreaker;

  const slotQuota = (slot: ProviderSlot): AiQuotaManager | undefined =>
    slot === 'primary'
      ? options.primaryQuotaManager
      : slot === 'secondary'
        ? options.secondaryQuotaManager
        : options.tertiaryQuotaManager;

  const recordQuotaExhaustion = (slot: ProviderSlot): void => {
    if (slot === 'primary') primaryQuotaExhaustions += 1;
    else if (slot === 'secondary') secondaryQuotaExhaustions += 1;
    else tertiaryQuotaExhaustions += 1;
  };

  const getChainNames = (): string[] => getAttemptOrder().map((slot) => slotProvider(slot).name);

  return {
    get name(): string {
      const names = getChainNames();
      if (names.length > 0) return names.join('->');
      return options.primary.name;
    },
    get model(): string {
      if (mode === 'secondary_only' && secondary) return secondary.model;
      if (mode === 'cloudflare_only' && tertiary) return tertiary.model;
      return options.primary.model;
    },
    get isConfigured(): boolean {
      return getAttemptOrder().length > 0;
    },

    getInvocationStats(): ProviderInvocationStats {
      const p = options.primary.getInvocationStats?.();
      const s = secondary?.getInvocationStats?.();
      const t = tertiary?.getInvocationStats?.();
      return {
        invocations: (p?.invocations ?? 0) + (s?.invocations ?? 0) + (t?.invocations ?? 0),
        successes: (p?.successes ?? 0) + (s?.successes ?? 0) + (t?.successes ?? 0),
        failures: (p?.failures ?? 0) + (s?.failures ?? 0) + (t?.failures ?? 0),
        totalLatencyMs:
          (p?.totalLatencyMs ?? 0) + (s?.totalLatencyMs ?? 0) + (t?.totalLatencyMs ?? 0),
        maxLatencyMs: Math.max(p?.maxLatencyMs ?? 0, s?.maxLatencyMs ?? 0, t?.maxLatencyMs ?? 0),
      };
    },

    getTelemetry(): ProviderRouterTelemetry {
      const neuronSnapshot = options.tertiaryNeuronBudget?.getSnapshot() ?? null;
      const usageStats = tertiary?.getUsageStats?.() ?? null;
      const cloudflareNeurons: CloudflareRouterTelemetry | null =
        neuronSnapshot || usageStats
          ? {
              usedToday: neuronSnapshot?.usedToday ?? usageStats?.estimatedNeurons ?? 0,
              maxPerDay: neuronSnapshot?.maxPerDay ?? 0,
              remainingToday: neuronSnapshot?.remainingToday ?? 0,
              isDistributed: neuronSnapshot?.isDistributed ?? false,
              utcDay: neuronSnapshot?.utcDay ?? new Date().toISOString().slice(0, 10),
              promptTokens: usageStats?.promptTokens ?? 0,
              completionTokens: usageStats?.completionTokens ?? 0,
              totalTokens: usageStats?.totalTokens ?? 0,
              estimatedNeurons: usageStats?.estimatedNeurons ?? 0,
              usageReportedResponses: usageStats?.usageReportedResponses ?? 0,
              usageEstimatedResponses: usageStats?.usageEstimatedResponses ?? 0,
            }
          : null;

      return {
        routingMode: mode,
        chain: getChainNames(),
        lastUsedProvider,
        primaryName: options.primary.name,
        primaryModel: options.primary.model,
        primaryConfigured: options.primary.isConfigured,
        secondaryName: secondary?.name ?? null,
        secondaryModel: secondary?.model ?? null,
        secondaryConfigured: Boolean(secondary?.isConfigured),
        tertiaryName: tertiary?.name ?? null,
        tertiaryModel: tertiary?.model ?? null,
        tertiaryConfigured: Boolean(tertiary?.isConfigured),
        failovers,
        primaryQuotaExhaustions,
        secondaryQuotaExhaustions,
        tertiaryQuotaExhaustions,
        tertiaryNeuronExhaustions,
        primaryStats: options.primary.getInvocationStats?.() ?? null,
        secondaryStats: secondary?.getInvocationStats?.() ?? null,
        tertiaryStats: tertiary?.getInvocationStats?.() ?? null,
        cloudflareNeurons,
      };
    },

    async generateStructuredJson(request: AiStructuredRequest): Promise<AiStructuredResponse> {
      const attemptOrder = getAttemptOrder();
      if (attemptOrder.length === 0) {
        throw new AiServiceError('AI_DISABLED', 'No AI provider is configured for routing', false);
      }

      let lastError: AiServiceError | null = null;

      for (let i = 0; i < attemptOrder.length; i++) {
        const slot = attemptOrder[i]!;
        const target = slotProvider(slot);
        const breaker = slotBreaker(slot);
        const quota = slotQuota(slot);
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
            breaker.cancelProbe();
            recordQuotaExhaustion(slot);
            lastError = new AiServiceError(
              'AI_RATE_LIMITED',
              `Quota exhausted for provider "${target.name}"`,
              false,
            );
            continue;
          }
        }

        let reservedNeurons = 0;
        let reservedDay: string | undefined;
        const neuronBudget = slot === 'tertiary' ? options.tertiaryNeuronBudget : null;
        if (neuronBudget) {
          const estimate = target.estimateRequestNeurons?.(request) ?? 1;
          const reservation = await neuronBudget.reserve(estimate);
          if (!reservation.allowed) {
            breaker.cancelProbe();
            tertiaryNeuronExhaustions += 1;
            lastError = new AiServiceError(
              'AI_RATE_LIMITED',
              `Daily neuron safety budget reached for provider "${target.name}"`,
              false,
            );
            continue;
          }
          reservedNeurons = reservation.reserved;
          reservedDay = reservation.utcDay;
        }

        try {
          const providerRequest =
            slot === 'tertiary' && typeof options.tertiaryTimeoutMs === 'number'
              ? { ...request, timeoutMs: options.tertiaryTimeoutMs }
              : request;
          const resp = await target.generateStructuredJson(providerRequest);
          if (neuronBudget && reservedNeurons > 0) {
            const actualNeurons =
              resp.usage?.usageSource === 'reported'
                ? resp.usage.estimatedNeurons
                : Math.max(reservedNeurons, resp.usage?.estimatedNeurons ?? 0);
            await neuronBudget.settle(reservedNeurons, actualNeurons, reservedDay);
          }
          // A 200 with unusable model output should not bypass a healthy backup.
          // Keep per-delivery fallback for a partially valid batch.
          if (request.isUsable) {
            let valid = false;
            try {
              valid = request.isUsable(JSON.parse(resp.rawText));
            } catch {
              /* invalid JSON */
            }
            if (!valid)
              throw new AiServiceError('AI_MALFORMED_RESPONSE', 'Unusable commentary response');
          }
          breaker.recordSuccess();
          lastUsedProvider = target.name;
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
          // No second settlement on invalid output. If usage is unknown the
          // reservation remains charged, including timeouts and transport errors.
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
