export type AiWorkload = 'moderation' | 'commentary' | 'ask';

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
export const DEFAULT_AI_QUOTA_CONFIG: AiQuotaConfig = {
  budgets: {
    moderation: { maxPerMinute: 7, maxPerDay: 220 },
    ask: { maxPerMinute: 5, maxPerDay: 160 },
    commentary: { maxPerMinute: 3, maxPerDay: 120 },
  },
};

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
  };
  private readonly dayHits: Record<AiWorkload, number[]> = {
    moderation: [],
    commentary: [],
    ask: [],
  };
  private readonly counters: Record<
    AiWorkload,
    { aiAccepted: number; quotaRejected: number; fallbackUsed: number }
  > = {
    moderation: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
    commentary: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
    ask: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
  };

  constructor(private readonly config: AiQuotaConfig = DEFAULT_AI_QUOTA_CONFIG) {}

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
