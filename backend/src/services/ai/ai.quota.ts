export type AiWorkload = 'moderation' | 'commentary' | 'ask' | 'summary';

export interface WorkloadBudget {
  readonly maxPerMinute: number;
  readonly maxPerDay: number;
}

export interface AiQuotaConfig {
  readonly budgets: Partial<Record<AiWorkload, WorkloadBudget>> & {
    moderation: WorkloadBudget;
    commentary: WorkloadBudget;
    ask: WorkloadBudget;
  };
  readonly providerCap?: WorkloadBudget;
}

const DEFAULT_SUMMARY_BUDGET: WorkloadBudget = {
  maxPerMinute: 2,
  maxPerDay: 40,
};

const DEFAULT_PROVIDER_CAP: WorkloadBudget = {
  maxPerMinute: 15,
  maxPerDay: 500,
};

function envPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

/**
 * Loads per-workload AND provider-wide budgets from environment variables with
 * safe free-tier defaults (provider cap 15 RPM / 500 RPD). Commentary is strictly
 * capped so it can NEVER starve chat moderation, Ask the Match, or summaries.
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
        maxPerMinute: envPositiveInt('AI_SUMMARY_RPM', DEFAULT_SUMMARY_BUDGET.maxPerMinute),
        maxPerDay: envPositiveInt('AI_SUMMARY_RPD', DEFAULT_SUMMARY_BUDGET.maxPerDay),
      },
    },
    providerCap: {
      maxPerMinute: envPositiveInt('AI_PROVIDER_RPM', DEFAULT_PROVIDER_CAP.maxPerMinute),
      maxPerDay: envPositiveInt('AI_PROVIDER_RPD', DEFAULT_PROVIDER_CAP.maxPerDay),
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

export interface AiGlobalQuotaStats {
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
  private globalMinuteHits: number[] = [];
  private globalDayHits: number[] = [];
  private readonly counters: Record<
    AiWorkload,
    { aiAccepted: number; quotaRejected: number; fallbackUsed: number }
  > = {
    moderation: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
    commentary: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
    ask: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
    summary: { aiAccepted: 0, quotaRejected: 0, fallbackUsed: 0 },
  };

  tryConsumeAsync?: (workload: AiWorkload, now?: number) => Promise<boolean>;

  constructor(private readonly config: AiQuotaConfig = loadAiQuotaConfigFromEnv()) {}

  private getBudget(workload: AiWorkload): WorkloadBudget {
    return this.config.budgets[workload] ?? DEFAULT_SUMMARY_BUDGET;
  }

  tryConsume(workload: AiWorkload, now: number = Date.now()): boolean {
    const budget = this.getBudget(workload);
    const providerCap = this.config.providerCap ?? DEFAULT_PROVIDER_CAP;
    const minCut = now - MINUTE_MS;
    const dayCut = now - DAY_MS;

    const mins = this.minuteHits[workload].filter((t) => t > minCut);
    const days = this.dayHits[workload].filter((t) => t > dayCut);
    this.globalMinuteHits = this.globalMinuteHits.filter((t) => t > minCut);
    this.globalDayHits = this.globalDayHits.filter((t) => t > dayCut);

    if (
      mins.length >= budget.maxPerMinute ||
      days.length >= budget.maxPerDay ||
      this.globalMinuteHits.length >= providerCap.maxPerMinute ||
      this.globalDayHits.length >= providerCap.maxPerDay
    ) {
      this.minuteHits[workload] = mins;
      this.dayHits[workload] = days;
      this.counters[workload].quotaRejected += 1;
      return false;
    }

    mins.push(now);
    days.push(now);
    this.globalMinuteHits.push(now);
    this.globalDayHits.push(now);
    this.minuteHits[workload] = mins;
    this.dayHits[workload] = days;
    this.counters[workload].aiAccepted += 1;
    return true;
  }

  recordFallback(workload: AiWorkload): void {
    this.counters[workload].fallbackUsed += 1;
  }

  recordDistributedDecision(
    workload: AiWorkload,
    allowed: boolean,
    now: number = Date.now(),
  ): void {
    const minCut = now - MINUTE_MS;
    const dayCut = now - DAY_MS;
    this.minuteHits[workload] = this.minuteHits[workload].filter((t) => t > minCut);
    this.dayHits[workload] = this.dayHits[workload].filter((t) => t > dayCut);
    this.globalMinuteHits = this.globalMinuteHits.filter((t) => t > minCut);
    this.globalDayHits = this.globalDayHits.filter((t) => t > dayCut);
    if (allowed) {
      this.minuteHits[workload].push(now);
      this.dayHits[workload].push(now);
      this.globalMinuteHits.push(now);
      this.globalDayHits.push(now);
      this.counters[workload].aiAccepted += 1;
    } else {
      this.counters[workload].quotaRejected += 1;
    }
  }

  getStats(workload: AiWorkload, now: number = Date.now()): AiQuotaStats {
    const budget = this.getBudget(workload);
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

  getGlobalStats(now: number = Date.now()): AiGlobalQuotaStats {
    const providerCap = this.config.providerCap ?? DEFAULT_PROVIDER_CAP;
    return {
      minuteUsed: this.globalMinuteHits.filter((t) => t > now - MINUTE_MS).length,
      dayUsed: this.globalDayHits.filter((t) => t > now - DAY_MS).length,
      maxPerMinute: providerCap.maxPerMinute,
      maxPerDay: providerCap.maxPerDay,
    };
  }
}

export async function consumeAiQuota(
  quotaManager: AiQuotaManager,
  workload: AiWorkload,
  now?: number,
): Promise<boolean> {
  return quotaManager.tryConsumeAsync
    ? quotaManager.tryConsumeAsync(workload, now)
    : quotaManager.tryConsume(workload, now);
}
