import assert from 'node:assert/strict';
import { estimateDailyCloudflareCoverage } from './cloudflare-preflight.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function loadEnvFileNonDestructive(filePath) {
  const map = new Map();
  if (!fs.existsSync(filePath)) return map;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
    map.set(key, val);
  }
  return map;
}

function getEnv(fileMap, key, fallback) {
  const fromProc = process.env[key];
  if (fromProc !== undefined) return fromProc;
  const fromFile = fileMap.get(key);
  if (fromFile !== undefined) return fromFile;
  return fallback;
}

function posInt(val, fallback) {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

// Owner-reported six-delivery synthetic preflight on 2026-12-26.
// Keep the old fixture for regression comparisons without mixing the two prompts.
const keyedSample = {
  batchFormat: 'keyed-v2',
  promptTokens: 163,
  completionTokens: 100,
  acceptedCount: 6,
};
export function computeAiCapacityPlan(input, sample = keyedSample) {
  const simIntervalMs = posInt(input.simIntervalMs, 2500);
  const batchSize = Math.min(12, posInt(input.batchSize, 6));
  const batchWaitMs = posInt(input.batchWaitMs, 16_000);
  const pollMs = posInt(input.pollMs, 1000);

  const deliveriesPerMinute = Number((60_000 / simIntervalMs).toFixed(2));
  const deliveriesPerDay = Math.round(86_400_000 / simIntervalMs);

  const requiredCommentaryRpm = Math.ceil(deliveriesPerMinute / batchSize);
  const requiredCommentaryRpd = Math.ceil(deliveriesPerDay / batchSize);
  const unbatchedCommentaryRpd = deliveriesPerDay;
  const batchingEfficiencyPct = Number(((1 - 1 / batchSize) * 100).toFixed(1));
  const fullBatchSpanMs = Math.max(0, (batchSize - 1) * simIntervalMs);

  const budgets = {
    moderation: {
      rpm: posInt(input.moderationRpm, 7),
      rpd: posInt(input.moderationRpd, 220),
    },
    ask: {
      rpm: posInt(input.askRpm, 5),
      rpd: posInt(input.askRpd, 160),
    },
    commentary: {
      rpm: posInt(input.commentaryRpm, 3),
      rpd: posInt(input.commentaryRpd, 120),
    },
    summary: {
      rpm: posInt(input.summaryRpm, 2),
      rpd: posInt(input.summaryRpd, 40),
    },
  };
  const providerCap = {
    rpm: posInt(input.providerRpm, 15),
    rpd: posInt(input.providerRpd, 500),
  };

  const routingMode = input.routingMode ?? 'primary_only';
  const active = input.aiEnabled !== false;
  const primaryEligible =
    active &&
    input.hasGeminiKey !== false &&
    routingMode !== 'secondary_only' &&
    routingMode !== 'cloudflare_only';
  const secondaryEnabled = Boolean(input.secondaryEnabled);
  const secondaryConfigured = Boolean(
    active &&
    secondaryEnabled &&
    input.hasSecondaryBaseUrl &&
    input.hasSecondaryApiKey &&
    input.secondaryModel,
  );
  const secondaryCap = secondaryConfigured
    ? {
        rpm: posInt(input.secondaryRpm, 15),
        rpd: posInt(input.secondaryRpd, 500),
      }
    : { rpm: 0, rpd: 0 };

  const cloudflareEnabled = Boolean(input.cloudflareEnabled);
  const cloudflareConfigured = Boolean(
    active &&
    cloudflareEnabled &&
    input.hasCloudflareAccountId &&
    input.hasCloudflareApiToken &&
    input.cloudflareModel,
  );
  const cloudflareMaxNeuronsPerDay = Math.min(
    10_000,
    posInt(input.cloudflareMaxNeuronsPerDay, 8500),
  );
  const cloudflareCap = cloudflareConfigured
    ? {
        rpm: posInt(input.cloudflareRpm, 10),
        rpd: posInt(input.cloudflareRpd, 1000),
        maxNeuronsPerDay: cloudflareMaxNeuronsPerDay,
      }
    : { rpm: 0, rpd: 0, maxNeuronsPerDay: cloudflareMaxNeuronsPerDay };

  const sumWorkloadRpm =
    budgets.moderation.rpm + budgets.ask.rpm + budgets.commentary.rpm + budgets.summary.rpm;
  const sumWorkloadRpd =
    budgets.moderation.rpd + budgets.ask.rpd + budgets.commentary.rpd + budgets.summary.rpd;

  const primaryCommentaryRpd = !primaryEligible
    ? 0
    : Math.min(budgets.commentary.rpd, providerCap.rpd);
  const primaryCommentaryRpm = !primaryEligible
    ? 0
    : Math.min(budgets.commentary.rpm, providerCap.rpm);
  const secondaryCommentaryRpd =
    routingMode === 'primary_only' || routingMode === 'cloudflare_only' ? 0 : secondaryCap.rpd;
  const secondaryCommentaryRpm =
    routingMode === 'primary_only' || routingMode === 'cloudflare_only' ? 0 : secondaryCap.rpm;
  // One historical probe, only comparable for this model and batch size.
  const cfSample =
    cloudflareConfigured &&
    batchSize === 6 &&
    input.cloudflareModel === '@cf/ibm-granite/granite-4.0-h-micro'
      ? estimateDailyCloudflareCoverage({
          promptTokens: sample.promptTokens,
          completionTokens: sample.completionTokens,
          acceptedCount: sample.acceptedCount,
          simIntervalMs,
          maxNeuronsPerDay: cloudflareMaxNeuronsPerDay,
          rpm: cloudflareCap.rpm,
          rpd: cloudflareCap.rpd,
          inputNeuronsPer1M: Number(input.cloudflareInputRate) || 1542,
          outputNeuronsPer1M: Number(input.cloudflareOutputRate) || 10158,
        })
      : null;
  const cloudflareCommentaryRpd =
    routingMode === 'primary_only' || routingMode === 'secondary_only'
      ? 0
      : (cfSample?.safeMaxBatchesPerDay ?? Math.min(cloudflareCap.rpd, cloudflareCap.rpm * 1440));
  const cloudflareCommentaryRpm =
    routingMode === 'primary_only' || routingMode === 'secondary_only' ? 0 : cloudflareCap.rpm;

  const effectiveCommentaryRpd =
    primaryCommentaryRpd + secondaryCommentaryRpd + cloudflareCommentaryRpd;
  const effectiveCommentaryRpm =
    primaryCommentaryRpm + secondaryCommentaryRpm + cloudflareCommentaryRpm;
  const remainingGapRpd = Math.max(0, requiredCommentaryRpd - effectiveCommentaryRpd);
  const remainingGapRpm = Math.max(0, requiredCommentaryRpm - effectiveCommentaryRpm);

  const theoreticalDailyCoveragePct = Math.min(
    100,
    Number(((effectiveCommentaryRpd * batchSize * 100) / deliveriesPerDay).toFixed(2)),
  );
  const theoreticalMinuteCoveragePct = Math.min(
    100,
    Number(((effectiveCommentaryRpm * batchSize * 100) / deliveriesPerMinute).toFixed(2)),
  );
  const unbatchedDailyCoveragePct = Math.min(
    100,
    Number(((effectiveCommentaryRpd * 100) / deliveriesPerDay).toFixed(2)),
  );

  const warnings = [];
  if (cloudflareCommentaryRpd && !cfSample)
    warnings.push({
      code: 'UNMEASURED_CLOUDFLARE_CAPACITY',
      message:
        'No comparable token sample. Daily request limits alone cannot establish neuron coverage.',
    });
  if (remainingGapRpd > 0) {
    warnings.push({
      code: 'INSUFFICIENT_COMMENTARY_RPD_FOR_FULL_COVERAGE',
      message: `Full batched commentary needs >= ${requiredCommentaryRpd} RPD (without retries); effective cap allows ${effectiveCommentaryRpd} RPD (~${theoreticalDailyCoveragePct}% max coverage).`,
    });
  }
  if (remainingGapRpm > 0) {
    warnings.push({
      code: 'INSUFFICIENT_COMMENTARY_RPM_FOR_FULL_COVERAGE',
      message: `Full batched commentary needs >= ${requiredCommentaryRpm} RPM; effective cap allows ${effectiveCommentaryRpm} RPM (~${theoreticalMinuteCoveragePct}% max coverage).`,
    });
  }
  if (batchSize > 1 && batchWaitMs < fullBatchSpanMs) {
    warnings.push({
      code: 'BATCH_WAIT_BELOW_FULL_BATCH_SPAN',
      message: `AI_COMMENTARY_BATCH_WAIT_MS (${batchWaitMs}ms) is below full ${batchSize}-ball span (${fullBatchSpanMs}ms) and will flush partial batches early.`,
    });
  }
  if (sumWorkloadRpm > providerCap.rpm) {
    warnings.push({
      code: 'WORKLOAD_RPM_SUM_EXCEEDS_PROVIDER_CAP',
      message: `Sum of workload RPM budgets (${sumWorkloadRpm}) exceeds AI_PROVIDER_RPM (${providerCap.rpm}); moderation may compete with other workloads during bursts.`,
    });
  }
  if (sumWorkloadRpd > providerCap.rpd) {
    warnings.push({
      code: 'WORKLOAD_RPD_SUM_EXCEEDS_PROVIDER_CAP',
      message: `Sum of workload RPD budgets (${sumWorkloadRpd}) exceeds AI_PROVIDER_RPD (${providerCap.rpd}); earlier workloads may exhaust daily cap.`,
    });
  }

  return {
    cadence: {
      simIntervalMs,
      deliveriesPerMinute,
      deliveriesPerDay,
      batchSize,
      batchWaitMs,
      pollMs,
      fullBatchSpanMs,
      batchingEfficiencyPct,
    },
    requirements: {
      unbatchedCommentaryRpd,
      requiredCommentaryRpm,
      requiredCommentaryRpd,
      remainingGapRpm,
      remainingGapRpd,
      note: 'Lower bounds before retries, partial flushes, moderation, Ask, and innings summaries.',
    },
    configuredBudgets: {
      ...budgets,
      providerCap,
      secondaryCap: {
        routingMode,
        enabled: secondaryEnabled,
        configured: secondaryConfigured,
        ...secondaryCap,
      },
      cloudflareCap: {
        enabled: cloudflareEnabled,
        configured: cloudflareConfigured,
        ...cloudflareCap,
        sample: cfSample ? { ...sample, source: 'synthetic preflight, 2026-12-26' } : null,
        historicalSixBallProjection: cfSample,
      },
      effectiveCombinedCommentary: {
        rpm: effectiveCommentaryRpm,
        rpd: effectiveCommentaryRpd,
      },
      sumWorkloadRpm,
      sumWorkloadRpd,
    },
    theoreticalCoverage: {
      note: 'Full-batch capacity estimate. Check persisted AI lines and fallbacks for actual coverage.',
      batchedDailyMaxPct: theoreticalDailyCoveragePct,
      batchedMinuteMaxPct: theoreticalMinuteCoveragePct,
      unbatchedDailyMaxPct: unbatchedDailyCoveragePct,
      moderationReserved: budgets.moderation.rpd > 0 && budgets.moderation.rpm > 0,
    },
    budgetSufficientForFullCommentary:
      batchWaitMs >= fullBatchSpanMs &&
      (!cloudflareCommentaryRpd ||
        Boolean(cfSample) ||
        primaryCommentaryRpd + secondaryCommentaryRpd >= requiredCommentaryRpd) &&
      effectiveCommentaryRpd >= requiredCommentaryRpd &&
      effectiveCommentaryRpm >= requiredCommentaryRpm,
    warnings,
  };
}

function runSelfTest() {
  const freeTier = computeAiCapacityPlan({
    simIntervalMs: 2500,
    batchSize: 6,
    batchWaitMs: 16_000,
    providerRpm: 15,
    providerRpd: 500,
    commentaryRpm: 3,
    commentaryRpd: 120,
    moderationRpm: 7,
    moderationRpd: 220,
    askRpm: 5,
    askRpd: 160,
    summaryRpm: 2,
    summaryRpd: 40,
  });
  assert.equal(freeTier.cadence.deliveriesPerDay, 34_560);
  assert.equal(freeTier.requirements.requiredCommentaryRpd, 5_760);
  assert.equal(freeTier.requirements.requiredCommentaryRpm, 4);
  assert.equal(freeTier.theoreticalCoverage.batchedDailyMaxPct, 2.08);
  assert.equal(freeTier.budgetSufficientForFullCommentary, false);
  assert.ok(
    freeTier.warnings.some((w) => w.code === 'INSUFFICIENT_COMMENTARY_RPD_FOR_FULL_COVERAGE'),
  );
  assert.ok(freeTier.warnings.some((w) => w.code === 'WORKLOAD_RPM_SUM_EXCEEDS_PROVIDER_CAP'));

  const shortWait = computeAiCapacityPlan({
    simIntervalMs: 2500,
    batchSize: 6,
    batchWaitMs: 3000,
  });
  assert.ok(shortWait.warnings.some((w) => w.code === 'BATCH_WAIT_BELOW_FULL_BATCH_SPAN'));

  const failoverPlan = computeAiCapacityPlan({
    simIntervalMs: 2500,
    batchSize: 6,
    batchWaitMs: 16_000,
    routingMode: 'failover',
    secondaryEnabled: true,
    hasSecondaryBaseUrl: true,
    hasSecondaryApiKey: true,
    secondaryModel: 'stub-model',
    secondaryRpm: 5,
    secondaryRpd: 6000,
    commentaryRpm: 3,
    commentaryRpd: 120,
    providerRpm: 15,
    providerRpd: 500,
  });
  assert.equal(failoverPlan.configuredBudgets.effectiveCombinedCommentary.rpd, 6120);
  assert.equal(failoverPlan.budgetSufficientForFullCommentary, true);
  assert.equal(failoverPlan.requirements.remainingGapRpd, 0);
  const cfConfig = {
    routingMode: 'failover',
    cloudflareEnabled: true,
    hasCloudflareAccountId: true,
    hasCloudflareApiToken: true,
    cloudflareModel: '@cf/ibm-granite/granite-4.0-h-micro',
    cloudflareRpd: 4200,
    cloudflareRpm: 6,
    secondaryEnabled: true,
    hasSecondaryBaseUrl: true,
    hasSecondaryApiKey: true,
    secondaryModel: 'test',
    secondaryRpd: 100,
  };
  const previous = {
    batchFormat: 'array',
    promptTokens: 342,
    completionTokens: 147,
    acceptedCount: 5,
  };
  const projection = computeAiCapacityPlan(cfConfig, previous);
  assert.equal(projection.theoreticalCoverage.batchedDailyMaxPct, 76.74);
  assert.equal(
    projection.configuredBudgets.cloudflareCap.historicalSixBallProjection.projectedAcceptedBalls,
    21000,
  );
  assert.equal(
    computeAiCapacityPlan({ ...cfConfig, aiEnabled: false }).theoreticalCoverage.batchedDailyMaxPct,
    0,
  );
  assert.equal(
    computeAiCapacityPlan({ ...cfConfig, cloudflareRpd: 6000 }, previous)
      .budgetSufficientForFullCommentary,
    false,
  );
  const local = { ...cfConfig, cloudflareRpd: 6000, secondaryEnabled: false };
  assert.equal(
    computeAiCapacityPlan(local, previous).theoreticalCoverage.batchedDailyMaxPct,
    75.09,
  );
  const current = computeAiCapacityPlan(local);
  const cf = current.configuredBudgets.cloudflareCap;
  assert.equal(cf.sample.batchFormat, 'keyed-v2');
  assert.equal(cf.historicalSixBallProjection.neuronsPerBatch, 1.267146);
  assert.equal(cf.historicalSixBallProjection.neuronLimited, 6703);
  assert.equal(cf.historicalSixBallProjection.projectedAcceptedBalls, 34560);
  assert.equal(current.requirements.remainingGapRpd, 0);
  assert.equal(current.theoreticalCoverage.batchedDailyMaxPct, 100);
  assert.equal(current.budgetSufficientForFullCommentary, true);
  assert.equal(
    computeAiCapacityPlan(cfConfig).configuredBudgets.cloudflareCap.historicalSixBallProjection
      .safeCoveragePct,
    72.92,
  );
  for (const limits of [
    { cloudflareMaxNeuronsPerDay: 4500 },
    { batchWaitMs: 3000 },
    { cloudflareRpd: 4200 },
    { routingMode: 'primary_only' },
    { hasCloudflareApiToken: false },
    { cloudflareModel: 'unmeasured' },
  ]) {
    assert.equal(
      computeAiCapacityPlan({ ...local, ...limits }).budgetSufficientForFullCommentary,
      false,
    );
  }
  console.log('ai-preflight self-test passed.');
}

async function runBoundedLiveVerification({ apiKey, model, timeoutMs }) {
  const { createGeminiProvider } = await import('../backend/dist/services/ai/gemini.client.js');
  const { createModerationService } =
    await import('../backend/dist/services/ai/moderation.service.js');
  const { createCommentaryService } =
    await import('../backend/dist/services/ai/commentary.service.js');
  const { AiQuotaManager } = await import('../backend/dist/services/ai/ai.quota.js');
  const { selectInningsHighlightsWithValidation } =
    await import('../backend/dist/services/ai/summary.service.js');
  const { createLogger } = await import('../backend/dist/utils/logger.js');

  const logger = createLogger('silent');
  const provider = createGeminiProvider({ apiKey, model, enabled: true });
  const quotaManager = new AiQuotaManager({
    budgets: {
      moderation: { maxPerMinute: 2, maxPerDay: 2 },
      commentary: { maxPerMinute: 1, maxPerDay: 1 },
      ask: { maxPerMinute: 1, maxPerDay: 1 },
      summary: { maxPerMinute: 1, maxPerDay: 1 },
    },
    providerCap: { maxPerMinute: 4, maxPerDay: 4 }, // Hard cap: max 4 requests total, zero retries.
  });

  const checks = [];

  // 1. Batched commentary (1 request)
  const commSvc = createCommentaryService({ provider, quotaManager, logger, timeoutMs });
  const commRes = await commSvc.generateForBatch([
    {
      matchId: 'preflight',
      cycleId: 'c1',
      seq: 1,
      inningsNumber: 1,
      overNumber: 0,
      legalBallCount: 1,
      batterName: 'Arun',
      bowlerName: 'Ravi',
      batterRuns: 0,
      extraRuns: 0,
      extraType: 'none',
      totalRuns: 0,
      isWicket: false,
      wicketType: null,
      boundaryType: 'none',
      freeHitDelivery: false,
    },
    {
      matchId: 'preflight',
      cycleId: 'c1',
      seq: 2,
      inningsNumber: 1,
      overNumber: 0,
      legalBallCount: 2,
      batterName: 'Arun',
      bowlerName: 'Ravi',
      batterRuns: 4,
      extraRuns: 0,
      extraType: 'none',
      totalRuns: 4,
      isWicket: false,
      wicketType: null,
      boundaryType: 'four',
      freeHitDelivery: false,
    },
  ]);
  const commItems = [...commRes.values()];
  checks.push({
    name: 'commentary_batch',
    status: commItems.some((i) => i.source === 'ai') ? 'PASS' : 'FALLBACK',
    aiAccepted: commItems.filter((i) => i.source === 'ai').length,
    total: commItems.length,
    errorCodes: [...new Set(commItems.map((i) => i.errorCode).filter(Boolean))],
    latencyMs: commItems[0]?.providerLatencyMs ?? null,
    model: commItems.find((i) => i.modelName)?.modelName ?? model,
  });

  // 2. Moderation (1 request, maxRetries: 0)
  const modSvc = createModerationService({
    provider,
    quotaManager,
    logger,
    timeoutMs,
    maxRetries: 0,
  });
  const modRes = await modSvc.moderate('What a great cover drive!');
  checks.push({
    name: 'moderation_safe',
    status: modRes.source === 'ai' && modRes.decision.allowed ? 'PASS' : modRes.source,
    source: modRes.source,
    allowed: modRes.decision.allowed,
    reasonCode: modRes.decision.reasonCode,
    latencyMs: modRes.latencyMs,
  });

  // 3. Ask intent classification (1 bounded request)
  let askCheck;
  if (quotaManager.tryConsume('ask')) {
    const start = performance.now();
    try {
      const resp = await provider.generateStructuredJson({
        systemInstruction:
          'Classify the cricket question intent. Return strict JSON {"intent":"top_scorer"|"score"|"sixes"|"unsupported"}.',
        prompt: '<question>Which batter has scored the most runs so far?</question>',
        timeoutMs,
        jsonSchema: {
          type: 'object',
          properties: {
            intent: { type: 'string', enum: ['top_scorer', 'score', 'sixes', 'unsupported'] },
          },
          required: ['intent'],
          additionalProperties: false,
        },
      });
      const parsed = JSON.parse(resp.rawText);
      askCheck = {
        name: 'ask_intent',
        status: parsed.intent === 'top_scorer' ? 'PASS' : 'UNEXPECTED_INTENT',
        intent: parsed.intent ?? null,
        latencyMs: Math.round(performance.now() - start),
      };
    } catch (err) {
      askCheck = {
        name: 'ask_intent',
        status: 'FAIL',
        error: err instanceof Error ? err.message : 'Unknown error',
      };
    }
  } else {
    askCheck = { name: 'ask_intent', status: 'SKIPPED_QUOTA' };
  }
  checks.push(askCheck);

  // 4. Grounded innings highlight selection (1 bounded request)
  const facts = {
    inningsNumber: 1,
    totalRuns: 152,
    wickets: 5,
    legalBalls: 120,
    targetRuns: null,
    extrasTotal: 8,
    topScorerName: 'Arun',
    topScorerRuns: 64,
    topBowlerName: 'Ravi',
    topBowlerWickets: 3,
    fours: 14,
    sixes: 6,
  };
  const sumRes = await selectInningsHighlightsWithValidation(facts, {
    provider,
    quotaManager,
    timeoutMs,
  });
  checks.push({
    name: 'innings_highlights',
    status: sumRes.source === 'ai' && sumRes.highlights.length === 3 ? 'PASS' : 'FALLBACK',
    source: sumRes.source,
    highlightCount: sumRes.highlights.length,
    model: sumRes.modelName,
  });

  return {
    executed: true,
    maxRequestsCap: 4,
    providerStats: provider.getInvocationStats?.() ?? null,
    checks,
  };
}

async function main() {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
    return;
  }

  const fileMap = loadEnvFileNonDestructive(path.resolve('backend/.env'));
  const aiEnabled = getEnv(fileMap, 'AI_ENABLED', 'true') !== 'false';
  const apiKey = getEnv(fileMap, 'GEMINI_API_KEY', '');
  const model = getEnv(fileMap, 'GEMINI_MODEL', 'gemini-3.5-flash-lite');
  const timeoutMs = posInt(getEnv(fileMap, 'AI_REQUEST_TIMEOUT_MS', '5000'), 5000);
  const maxRetries = Math.max(0, Number(getEnv(fileMap, 'AI_MAX_RETRIES', '2')) || 0);
  const routingMode = getEnv(fileMap, 'AI_ROUTING_MODE', 'primary_only');
  const secondaryEnabled = getEnv(fileMap, 'AI_SECONDARY_ENABLED', 'false') === 'true';
  const secondaryProviderName = getEnv(fileMap, 'AI_SECONDARY_PROVIDER_NAME', 'openai_compatible');
  const hasSecondaryBaseUrl = Boolean(getEnv(fileMap, 'AI_SECONDARY_BASE_URL', ''));
  const hasSecondaryApiKey = Boolean(getEnv(fileMap, 'AI_SECONDARY_API_KEY', ''));
  const secondaryModel = getEnv(fileMap, 'AI_SECONDARY_MODEL', '');
  const cloudflareEnabled = getEnv(fileMap, 'CLOUDFLARE_AI_ENABLED', 'false') === 'true';
  const hasCloudflareAccountId = Boolean(getEnv(fileMap, 'CLOUDFLARE_ACCOUNT_ID', ''));
  const hasCloudflareApiToken = Boolean(getEnv(fileMap, 'CLOUDFLARE_API_TOKEN', ''));
  const cloudflareModel = getEnv(
    fileMap,
    'CLOUDFLARE_AI_MODEL',
    '@cf/ibm-granite/granite-4.0-h-micro',
  );
  const cloudflareMaxNeuronsPerDay = getEnv(fileMap, 'CLOUDFLARE_MAX_NEURONS_PER_DAY', '8500');

  const plan = computeAiCapacityPlan({
    aiEnabled,
    hasGeminiKey: Boolean(apiKey),
    cloudflareInputRate: getEnv(fileMap, 'CLOUDFLARE_INPUT_NEURONS_PER_1M', '1542'),
    cloudflareOutputRate: getEnv(fileMap, 'CLOUDFLARE_OUTPUT_NEURONS_PER_1M', '10158'),
    simIntervalMs: getEnv(fileMap, 'SIMULATOR_INTERVAL_MS', '2500'),
    batchSize: getEnv(fileMap, 'AI_COMMENTARY_BATCH_SIZE', '6'),
    batchWaitMs: getEnv(fileMap, 'AI_COMMENTARY_BATCH_WAIT_MS', '16000'),
    pollMs: getEnv(fileMap, 'AI_COMMENTARY_POLL_MS', '1000'),
    providerRpm: getEnv(fileMap, 'AI_PROVIDER_RPM', '15'),
    providerRpd: getEnv(fileMap, 'AI_PROVIDER_RPD', '500'),
    commentaryRpm: getEnv(fileMap, 'AI_COMMENTARY_RPM', '3'),
    commentaryRpd: getEnv(fileMap, 'AI_COMMENTARY_RPD', '120'),
    moderationRpm: getEnv(fileMap, 'AI_MODERATION_RPM', '7'),
    moderationRpd: getEnv(fileMap, 'AI_MODERATION_RPD', '220'),
    askRpm: getEnv(fileMap, 'AI_ASK_RPM', '5'),
    askRpd: getEnv(fileMap, 'AI_ASK_RPD', '160'),
    summaryRpm: getEnv(fileMap, 'AI_SUMMARY_RPM', '2'),
    summaryRpd: getEnv(fileMap, 'AI_SUMMARY_RPD', '40'),
    routingMode,
    secondaryEnabled,
    hasSecondaryBaseUrl,
    hasSecondaryApiKey,
    secondaryModel,
    secondaryRpm: getEnv(fileMap, 'AI_SECONDARY_RPM', '15'),
    secondaryRpd: getEnv(fileMap, 'AI_SECONDARY_RPD', '500'),
    cloudflareEnabled,
    hasCloudflareAccountId,
    hasCloudflareApiToken,
    cloudflareModel,
    cloudflareRpm: getEnv(fileMap, 'CLOUDFLARE_AI_RPM', '10'),
    cloudflareRpd: getEnv(fileMap, 'CLOUDFLARE_AI_RPD', '1000'),
    cloudflareMaxNeuronsPerDay,
  });

  const optInLive = process.argv.includes('--live') || process.env.AI_PREFLIGHT_LIVE === 'true';

  let liveVerification = {
    executed: false,
    reason: 'Opt-in live probe not requested. Pass --live to run <= 4 bounded provider checks.',
  };

  if (optInLive) {
    if (!aiEnabled || !apiKey) {
      liveVerification = {
        executed: false,
        reason: 'AI_ENABLED is false or GEMINI_API_KEY is absent.',
      };
    } else {
      liveVerification = await runBoundedLiveVerification({ apiKey, model, timeoutMs });
    }
  }

  console.log(
    JSON.stringify(
      {
        scope: 'ai-preflight',
        redactedConfig: {
          aiEnabled,
          hasGeminiApiKey: Boolean(apiKey),
          geminiModel: model,
          routingMode,
          secondaryEnabled,
          secondaryProviderName,
          hasSecondaryBaseUrl,
          hasSecondaryApiKey,
          secondaryModel: secondaryModel || null,
          cloudflareEnabled,
          hasCloudflareAccountId,
          hasCloudflareApiToken,
          cloudflareModel: cloudflareModel || null,
          cloudflareMaxNeuronsPerDay: Math.min(10_000, posInt(cloudflareMaxNeuronsPerDay, 8500)),
          requestTimeoutMs: timeoutMs,
          maxRetries,
        },
        capacityPlan: plan,
        liveVerification,
      },
      null,
      2,
    ),
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
