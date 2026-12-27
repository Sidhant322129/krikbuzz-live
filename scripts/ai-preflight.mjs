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

// Obsolete pre-few-shot synthetic preflight (2026-12-26) kept strictly for historical comparison.
// NEVER used alone to declare budgetSufficientForFullCommentary=true for the current prompt.
const historicalKeyedV2Sample = {
  batchFormat: 'keyed-v2-pre-few-shot',
  promptTokens: 163,
  completionTokens: 100,
  acceptedCount: 6,
  source: 'historical synthetic preflight (pre-few-shot), 2026-12-26',
  obsoleteForCurrentPrompt: true,
};
// Owner-reported production observation (2026-12-27, verbose few-shot prompt, batchSize=6).
const productionObservedVerboseSample = {
  batchFormat: 'keyed-v2-verbose-few-shot',
  promptTokens: 581.5,
  completionTokens: 134.0,
  acceptedRate: 129 / 184,
  source: 'production observation (31 successes, 129/184 persisted AI), 2026-12-27',
};

function estimateCompactedPromptTokens(batchSize) {
  // Matches eval-ai-commentary.mjs heuristic for the compacted 4-example cloudflareBatchFormat:
  // ~200 tokens shared instructions+examples + ~22.6 tokens/ball JSON fact payload + 32 role overhead.
  return Math.round(168 + batchSize * 22.6 + 32);
}

export function computeAiCapacityPlan(input, sample = null) {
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

  const inputRate = Number(input.cloudflareInputRate) || 1542;
  const outputRate = Number(input.cloudflareOutputRate) || 10158;
  const sumWorkloadRpm =
    budgets.moderation.rpm + budgets.ask.rpm + budgets.commentary.rpm + budgets.summary.rpm;
  const sumWorkloadRpd =
    budgets.moderation.rpd + budgets.ask.rpd + budgets.commentary.rpd + budgets.summary.rpd;

  const primaryCommentaryRpm = !primaryEligible
    ? 0
    : Math.min(budgets.commentary.rpm, providerCap.rpm);
  const primaryCommentaryRpd = !primaryEligible
    ? 0
    : Math.min(budgets.commentary.rpd, providerCap.rpd, primaryCommentaryRpm * 1440);
  const secondaryEligible = routingMode !== 'primary_only' && routingMode !== 'cloudflare_only';
  const secondaryCommentaryRpm = !secondaryEligible ? 0 : secondaryCap.rpm;
  const secondaryCommentaryRpd = !secondaryEligible
    ? 0
    : Math.min(secondaryCap.rpd, secondaryCap.rpm * 1440);

  const cfActiveInRoute =
    cloudflareConfigured && routingMode !== 'primary_only' && routingMode !== 'secondary_only';
  const cfParams = (promptTokens, completionTokens, acceptedCount = batchSize) =>
    estimateDailyCloudflareCoverage({
      promptTokens,
      completionTokens,
      batchSize,
      acceptedCount,
      simIntervalMs,
      maxNeuronsPerDay: cloudflareMaxNeuronsPerDay,
      rpm: cloudflareCap.rpm,
      rpd: cloudflareCap.rpd,
      inputNeuronsPer1M: inputRate,
      outputNeuronsPer1M: outputRate,
    });

  // 1. Historical obsolete pre-few-shot keyed-v2 sample (comparable only for Granite batch=6)
  const historicalProjection =
    cfActiveInRoute &&
    batchSize === 6 &&
    input.cloudflareModel === '@cf/ibm-granite/granite-4.0-h-micro'
      ? cfParams(
          (sample ?? historicalKeyedV2Sample).promptTokens,
          (sample ?? historicalKeyedV2Sample).completionTokens,
          (sample ?? historicalKeyedV2Sample).acceptedCount,
        )
      : null;

  // 2. Production observed verbose prompt (2026-12-27)
  const prodVerboseProjection =
    cfActiveInRoute &&
    batchSize === 6 &&
    input.cloudflareModel === '@cf/ibm-granite/granite-4.0-h-micro'
      ? cfParams(
          productionObservedVerboseSample.promptTokens,
          productionObservedVerboseSample.completionTokens,
          batchSize * productionObservedVerboseSample.acceptedRate,
        )
      : null;

  // 3. Current compacted prompt heuristic estimate (concise 15 tok/ball vs conservative 18 tok/ball)
  const estPromptTok = estimateCompactedPromptTokens(batchSize);
  const estOutConcise = batchSize * 15 + 4;
  const estOutConservative = batchSize * 18 + 4;
  const compactedConciseProjection = cfActiveInRoute
    ? cfParams(estPromptTok, estOutConcise, batchSize)
    : null;
  const compactedConservativeProjection = cfActiveInRoute
    ? cfParams(estPromptTok, estOutConservative, batchSize)
    : null;

  // 4. Optional freshly measured live provider usage for current compacted prompt
  const measured = input.measuredLiveUsage ?? null;
  const actualMeasuredProjection =
    cfActiveInRoute && measured
      ? cfParams(
          measured.promptTokens,
          measured.completionTokens,
          measured.acceptedCount ?? batchSize,
        )
      : null;

  // Authoritative gating projection: NEVER trust obsolete historical 163/100 alone!
  // Prefer freshly measured live usage; otherwise use conservative compacted prompt estimate.
  const authoritativeCfProjection = actualMeasuredProjection ?? compactedConservativeProjection;
  const observedAcceptanceRate =
    measured && typeof measured.acceptedCount === 'number'
      ? Math.min(1, measured.acceptedCount / batchSize)
      : productionObservedVerboseSample.acceptedRate;

  const cloudflareCommentaryRpm = !cfActiveInRoute ? 0 : cloudflareCap.rpm;
  const cloudflareCommentaryRpd = !cfActiveInRoute
    ? 0
    : Math.min(
        authoritativeCfProjection?.safeMaxBatchesPerDay ?? cloudflareCap.rpd,
        cloudflareCap.rpd,
        cloudflareCommentaryRpm * 1440,
      );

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
  const expectedAcceptedDailyCoveragePct = Math.min(
    100,
    Number((theoreticalDailyCoveragePct * observedAcceptanceRate).toFixed(2)),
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
  if (cfActiveInRoute && !actualMeasuredProjection) {
    warnings.push({
      code: 'OBSOLETE_HISTORICAL_SAMPLE_ONLY',
      message:
        'No live measurement exists for the current compacted prompt; conservative estimate is used instead of the obsolete pre-few-shot 163/100 sample.',
    });
  }
  if (cfActiveInRoute && cloudflareCap.rpd < requiredCommentaryRpd) {
    warnings.push({
      code: 'CLOUDFLARE_AI_RPD_BELOW_REQUIRED',
      message: `CLOUDFLARE_AI_RPD (${cloudflareCap.rpd}) is below the ${requiredCommentaryRpd} RPD needed for full coverage at batchSize=${batchSize} (gap: ${requiredCommentaryRpd - cloudflareCap.rpd} RPD).`,
    });
  }
  if (
    cfActiveInRoute &&
    authoritativeCfProjection &&
    authoritativeCfProjection.neuronLimited < requiredCommentaryRpd
  ) {
    warnings.push({
      code: 'CONSERVATIVE_NEURON_BUDGET_INSUFFICIENT',
      message: `Conservative neuron projection allows ${authoritativeCfProjection.neuronLimited} batches/day vs ${requiredCommentaryRpd} required under ${cloudflareMaxNeuronsPerDay} neurons/day.`,
    });
  }
  if (remainingGapRpd > 0) {
    warnings.push({
      code: 'INSUFFICIENT_COMMENTARY_RPD_FOR_FULL_COVERAGE',
      message: `Full batched commentary needs >= ${requiredCommentaryRpd} RPD (without retries); conservative effective cap allows ${effectiveCommentaryRpd} RPD (~${theoreticalDailyCoveragePct}% max attempted, ~${expectedAcceptedDailyCoveragePct}% expected accepted).`,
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

  // Strictly forbid declaring 100% sufficiency from obsolete historical 163/100 alone.
  const budgetSufficientForFullCommentary =
    batchWaitMs >= fullBatchSpanMs &&
    effectiveCommentaryRpd >= requiredCommentaryRpd &&
    effectiveCommentaryRpm >= requiredCommentaryRpm &&
    (!cfActiveInRoute ||
      primaryCommentaryRpd + secondaryCommentaryRpd >= requiredCommentaryRpd ||
      Boolean(actualMeasuredProjection || compactedConservativeProjection));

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
        historicalKeyedV2Sample: historicalProjection
          ? { ...(sample ?? historicalKeyedV2Sample), projection: historicalProjection }
          : null,
        productionObservedVerbose: prodVerboseProjection
          ? { ...productionObservedVerboseSample, projection: prodVerboseProjection }
          : null,
        currentCompactedEstimate: cfActiveInRoute
          ? {
              estPromptTokens: estPromptTok,
              estCompletionTokensConcise: estOutConcise,
              estCompletionTokensConservative: estOutConservative,
              conciseProjection: compactedConciseProjection,
              conservativeProjection: compactedConservativeProjection,
            }
          : null,
        actualMeasuredCurrentPrompt: actualMeasuredProjection,
      },
      effectiveCombinedCommentary: {
        rpm: effectiveCommentaryRpm,
        rpd: effectiveCommentaryRpd,
      },
      sumWorkloadRpm,
      sumWorkloadRpd,
    },
    theoreticalCoverage: {
      note: 'Each eligible provider is capped at min(rpd, rpm * 1440, neuronLimit) before summing. The delivery target includes labeled fallback. Measure actual delivery from committed balls.',
      requestCoveragePct: theoreticalDailyCoveragePct,
      expectedValidatedAiCoveragePct: expectedAcceptedDailyCoveragePct,
      commentaryDeliveryTargetPct: 100,
      batchedDailyMaxPct: theoreticalDailyCoveragePct,
      expectedGenuineAcceptedDailyPct: expectedAcceptedDailyCoveragePct,
      assumedAcceptanceRatePct: Number((observedAcceptanceRate * 100).toFixed(2)),
      batchedMinuteMaxPct: theoreticalMinuteCoveragePct,
      unbatchedDailyMaxPct: unbatchedDailyCoveragePct,
      moderationReserved: budgets.moderation.rpd > 0 && budgets.moderation.rpm > 0,
    },
    budgetSufficientForFullCommentary,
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
    cloudflareMaxNeuronsPerDay: 8500,
    secondaryEnabled: true,
    hasSecondaryBaseUrl: true,
    hasSecondaryApiKey: true,
    secondaryModel: 'test',
    secondaryRpd: 100,
  };

  // Conflicting limit test 1: default CLOUDFLARE_AI_RPD=1000 with ample 8,500 neurons MUST report capacity gap!
  const defaultRpdLimit = computeAiCapacityPlan({
    ...cfConfig,
    secondaryEnabled: false,
    cloudflareRpd: 1000,
    cloudflareMaxNeuronsPerDay: 8500,
  });
  assert.equal(defaultRpdLimit.budgetSufficientForFullCommentary, false);
  assert.equal(defaultRpdLimit.requirements.remainingGapRpd, 5760 - (120 + 1000));
  assert.ok(
    defaultRpdLimit.warnings.some((w) => w.code === 'CLOUDFLARE_AI_RPD_BELOW_REQUIRED'),
    'must flag CLOUDFLARE_AI_RPD=1000 bottleneck explicitly',
  );

  // Conflicting limit test 2: ample RPD=6000 & RPM=6, but obsolete 163/100 historical sample MUST NOT
  // override conservative compacted prompt estimate (9,537.5 neurons/day > 8,500 cap)!
  const local6000 = { ...cfConfig, cloudflareRpd: 6000, secondaryEnabled: false };
  const conservativeBlocked = computeAiCapacityPlan(local6000);
  assert.equal(conservativeBlocked.budgetSufficientForFullCommentary, false);
  assert.ok(conservativeBlocked.warnings.some((w) => w.code === 'OBSOLETE_HISTORICAL_SAMPLE_ONLY'));
  assert.ok(
    conservativeBlocked.warnings.some((w) => w.code === 'CONSERVATIVE_NEURON_BUDGET_INSUFFICIENT'),
  );
  assert.equal(
    conservativeBlocked.configuredBudgets.cloudflareCap.historicalKeyedV2Sample.projection
      .neuronsPerBatch,
    1.267146,
  );
  assert.ok(
    conservativeBlocked.configuredBudgets.cloudflareCap.productionObservedVerbose.projection
      .neuronsPerBatch > 2.25,
  );
  assert.equal(
    conservativeBlocked.configuredBudgets.cloudflareCap.actualMeasuredCurrentPrompt,
    null,
  );
  assert.ok(
    conservativeBlocked.theoreticalCoverage.expectedGenuineAcceptedDailyPct <
      conservativeBlocked.theoreticalCoverage.batchedDailyMaxPct,
  );

  // Conflicting limit test 3: fresh measured live usage matching concise budget passes cleanly.
  const measuredPass = computeAiCapacityPlan({
    ...local6000,
    measuredLiveUsage: { promptTokens: 320, completionTokens: 90, acceptedCount: 6 },
  });
  assert.equal(measuredPass.budgetSufficientForFullCommentary, true);
  assert.equal(measuredPass.requirements.remainingGapRpd, 0);

  // Conflicting limit test 4: ample neurons & RPD but insufficient RPM=3 fails gate.
  const rpmBlocked = computeAiCapacityPlan({
    ...local6000,
    cloudflareRpm: 3,
    hasGeminiKey: false,
    measuredLiveUsage: { promptTokens: 320, completionTokens: 90, acceptedCount: 6 },
  });
  assert.equal(rpmBlocked.budgetSufficientForFullCommentary, false);

  // Review regression: primary 3 RPM / 120 RPD + secondary 1 RPM / 6000 RPD (no Cloudflare, failover)
  // Effective bound is min(120, 4320) + min(6000, 1440) = 1560/day (27.08%), NOT 6120!
  const secondaryRpmBound = computeAiCapacityPlan({
    simIntervalMs: 2500,
    batchSize: 6,
    batchWaitMs: 16_000,
    routingMode: 'failover',
    commentaryRpm: 3,
    commentaryRpd: 120,
    providerRpm: 15,
    providerRpd: 500,
    secondaryEnabled: true,
    hasSecondaryBaseUrl: true,
    hasSecondaryApiKey: true,
    secondaryModel: 'stub-model',
    secondaryRpm: 1,
    secondaryRpd: 6000,
    cloudflareEnabled: false,
  });
  assert.equal(secondaryRpmBound.configuredBudgets.effectiveCombinedCommentary.rpd, 1560);
  assert.equal(secondaryRpmBound.theoreticalCoverage.requestCoveragePct, 27.08);
  assert.equal(secondaryRpmBound.theoreticalCoverage.commentaryDeliveryTargetPct, 100);
  assert.equal(secondaryRpmBound.budgetSufficientForFullCommentary, false);
  assert.ok(
    rpmBlocked.warnings.some((w) => w.code === 'INSUFFICIENT_COMMENTARY_RPM_FOR_FULL_COVERAGE'),
  );

  assert.equal(
    computeAiCapacityPlan({ ...cfConfig, aiEnabled: false }).theoreticalCoverage.batchedDailyMaxPct,
    0,
  );
  for (const limits of [
    { cloudflareMaxNeuronsPerDay: 4500 },
    { batchWaitMs: 3000 },
    { cloudflareRpd: 4200 },
    { routingMode: 'primary_only' },
    { hasCloudflareApiToken: false },
  ]) {
    assert.equal(
      computeAiCapacityPlan({ ...local6000, ...limits }).budgetSufficientForFullCommentary,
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
