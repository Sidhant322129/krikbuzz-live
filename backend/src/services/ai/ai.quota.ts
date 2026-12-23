export type AiWorkload = 'moderation' | 'commentary' | 'ask' | 'summary';

export interface WorkloadBudget {
  readonly maxPerMinute: number;
  readonly maxPerDay: number;
}

export interface AiQuotaConfig {
  readonly budgets: Record<AiWorkload, WorkloadBudget>;
}

/**
 * Default free-tier friendly budgets (total <= 15 RPM / 500 RPD by default).
 * Commentary has a strict cap so it can NEVER starve chat moderation or Ask the Match Q&A.
 */
function envPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

/**
 * Loads workload budgets from environment variables with safe free-tier defaults
 * (total <= 15 RPM / 500 RPD). Commentary is strictly capped so it never starves
 * chat moderation or Ask the Match Q&A.
 */
export function loadAiQuotaConfigFromEnv(): AiQuotaConfig {
  return {
    budgets: {
      moderation: {
        maxPerMinute: envPositiveInt('AI_MODERATION_RPM', 7),
        maxPerDay: envPositiveInt('AI_MODERATION_RPD', 220),
      },
      ask: {
        maxPerMinute: envPositiveInt('AI_ASK_RPM', 5),
        maxPerDay: envPositiveInt('AI_ASK_RPD', 160),
      },
      commentary: {
        maxPerMinute: envPositiveInt('AI_COMMENTARY_RPM', 3),
        maxPerDay: envPositiveInt('AI_COMMENTARY_RPD', 120),
      },
      summary: {
        maxPerMinute: envPositiveInt('AI_SUMMARY_RPM', 2),
        maxPerDay: envPositiveInt('AI_SUMMARY_RPD', 40),
      },
    },
  };
}

export interface AiQuotaStats {
  aiAccepted: number;
  quotaRejected: number;
  fallbackUsed: number;
  minuteUsed: number;
  dayUsed: number;
  maxPerMinute: number;
  maxPerDay: number;
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export class AiQuotaManager {
  private readonly minuteHits: Record<AiWorkload, number[]> = {
    moderation: [],
    commentary: [],
    ask: [],
    summary: [],
  };
  private readonly dayHits: Record<AiWorkload, number[]> = {
    moderation: [],
    commentary: [],
    ask: [],
    summary: [],
  };
  private readonly counters: Record<
    AiWorkload,
    { aiAccepted: number; quotaRejected: number; fallbackUsed: number }
  > = {
    moderation: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
    commentary: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
    ask: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
    summary: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
  };

  constructor(private readonly config: AiQuotaConfig = loadAiQuotaConfigFromEnv()) {}

  tryConsume(workload: AiWorkload, now: number = Date.now()): boolean {
    const budget = this.config.budgets[workload];
    const minCut = now - MINUTE_MS;
    const dayCut = now - DAY_MS;

    const mins = this.minuteHits[workload].filter((t) => t > minCut);
    const days = this.dayHits[workload].filter((t) => t > dayCut);

    if (mins.length >= budget.maxPerMinute || days.length >= budget.maxPerDay) {
      this.minuteHits[workload] = mins;
      this.dayHits[workload] = days;
      this.counters[workload].quotaRejected += 1;
      return false;
    }

    mins.push(now);
    days.push(now);
    this.minuteHits[workload] = mins;
    this.dayHits[workload] = days;
    this.counters[workload].aiAccepted += 1;
    return true;
  }

  recordFallback(workload: AiWorkload): void {
    this.counters[workload].fallbackUsed += 1;
  }

  getStats(workload: AiWorkload, now: number = Date.now()): AiQuotaStats {
    const budget = this.config.budgets[workload];
    const minuteUsed = this.minuteHits[workload].filter((t) => t > now - MINUTE_MS).length;
    const dayUsed = this.dayHits[workload].filter((t) => t > now - DAY_MS).length;
    return {
      ...this.counters[workload],
      minuteUsed,
      dayUsed,
      maxPerMinute: budget.maxPerMinute,
      maxPerDay: budget.maxPerDay,
    };
  }
}
