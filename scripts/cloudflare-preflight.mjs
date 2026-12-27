import assert from 'node:assert/strict';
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

function getEnv(fileMap, key, fallback = '') {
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

function posNum(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function redactStrings(value, secrets) {
  let out = String(value);
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.replaceAll(s, '[REDACTED]');
  }
  return out;
}

const SAMPLE_BATCH = [
  {
    matchId: 'cf-preflight',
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
    matchId: 'cf-preflight',
    cycleId: 'c1',
    seq: 2,
    inningsNumber: 1,
    overNumber: 0,
    legalBallCount: 2,
    batterName: 'Arun',
    bowlerName: 'Ravi',
    batterRuns: 1,
    extraRuns: 0,
    extraType: 'none',
    totalRuns: 1,
    isWicket: false,
    wicketType: null,
    boundaryType: 'none',
    freeHitDelivery: false,
  },
  {
    matchId: 'cf-preflight',
    cycleId: 'c1',
    seq: 3,
    inningsNumber: 1,
    overNumber: 0,
    legalBallCount: 3,
    batterName: 'Kiran',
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
  {
    matchId: 'cf-preflight',
    cycleId: 'c1',
    seq: 4,
    inningsNumber: 1,
    overNumber: 0,
    legalBallCount: 4,
    batterName: 'Kiran',
    bowlerName: 'Ravi',
    batterRuns: 0,
    extraRuns: 1,
    extraType: 'wide',
    totalRuns: 1,
    isWicket: false,
    wicketType: null,
    boundaryType: 'none',
    freeHitDelivery: false,
  },
  {
    matchId: 'cf-preflight',
    cycleId: 'c1',
    seq: 5,
    inningsNumber: 1,
    overNumber: 0,
    legalBallCount: 4,
    batterName: 'Kiran',
    bowlerName: 'Ravi',
    batterRuns: 6,
    extraRuns: 0,
    extraType: 'none',
    totalRuns: 6,
    isWicket: false,
    wicketType: null,
    boundaryType: 'six',
    freeHitDelivery: false,
  },
  {
    matchId: 'cf-preflight',
    cycleId: 'c1',
    seq: 6,
    inningsNumber: 1,
    overNumber: 0,
    legalBallCount: 5,
    batterName: 'Kiran',
    bowlerName: 'Ravi',
    batterRuns: 0,
    extraRuns: 0,
    extraType: 'none',
    totalRuns: 0,
    isWicket: true,
    wicketType: 'bowled',
    dismissedPlayerName: 'Kiran',
    boundaryType: 'none',
    freeHitDelivery: false,
  },
];

export function estimateDailyCloudflareCoverage({
  promptTokens,
  completionTokens,
  batchSize = 6,
  acceptedCount = batchSize,
  rpm = 10,
  rpd = 1000,
  simIntervalMs = 2500,
  maxNeuronsPerDay = 8500,
  inputNeuronsPer1M = 1542,
  outputNeuronsPer1M = 10_158,
}) {
  const deliveriesPerDay = Math.round(86_400_000 / simIntervalMs);
  const neuronsPerBatch = Number(
    (
      (promptTokens * inputNeuronsPer1M + completionTokens * outputNeuronsPer1M) /
      1_000_000
    ).toFixed(6),
  );
  const neuronsPerBall = Number((neuronsPerBatch / batchSize).toFixed(6));
  // Redis charges whole thousandths rounded up. Include request limits and
  // observed validation losses rather than treating every answer as usable.
  const charged = Math.ceil(neuronsPerBatch * 1000) / 1000;
  const neuronLimited = charged > 0 ? Math.floor(Math.min(10000, maxNeuronsPerDay) / charged) : 0;
  const safeMaxBatchesPerDay = Math.min(
    neuronLimited,
    rpd,
    rpm * 1440,
    Math.ceil(deliveriesPerDay / batchSize),
  );
  const projectedAcceptedBalls = Math.min(
    deliveriesPerDay,
    Math.floor(safeMaxBatchesPerDay * acceptedCount),
  );
  const fullTierMaxBatchesPerDay = neuronsPerBatch > 0 ? Math.floor(10_000 / neuronsPerBatch) : 0;
  const safeBallsPerDay = Math.min(deliveriesPerDay, safeMaxBatchesPerDay * batchSize);
  const fullTierBallsPerDay = fullTierMaxBatchesPerDay * batchSize;
  return {
    batchSize,
    deliveriesPerDay,
    neuronsPerBatch,
    neuronsPerBall,
    inputNeuronsPer1M,
    outputNeuronsPer1M,
    maxNeuronsPerDay,
    rpm,
    rpd,
    neuronLimited,
    projectedAcceptedBalls,
    projectedAcceptedPct: Number(((projectedAcceptedBalls * 100) / deliveriesPerDay).toFixed(2)),
    safeMaxBatchesPerDay,
    safeBallsPerDay,
    safeCoveragePct: Number(Math.min(100, (safeBallsPerDay * 100) / deliveriesPerDay).toFixed(2)),
    fullTierMaxBatchesPerDay,
    fullTierBallsPerDay,
    fullTierCoveragePct: Number(
      Math.min(100, (fullTierBallsPerDay * 100) / deliveriesPerDay).toFixed(2),
    ),
  };
}

async function runSelfTest() {
  const est = estimateDailyCloudflareCoverage({
    rpd: 4200,
    promptTokens: 250,
    completionTokens: 160,
    batchSize: 6,
    simIntervalMs: 2500,
    maxNeuronsPerDay: 8500,
    inputNeuronsPer1M: 1542,
    outputNeuronsPer1M: 10_158,
  });
  assert.ok(est.neuronsPerBatch > 2 && est.neuronsPerBatch < 2.1);
  assert.ok(est.safeMaxBatchesPerDay > 4000);
  assert.ok(est.safeCoveragePct > 65);
  const sample = { promptTokens: 342, completionTokens: 147, acceptedCount: 5 };
  assert.equal(estimateDailyCloudflareCoverage(sample).safeMaxBatchesPerDay, 1000);
  const capped = estimateDailyCloudflareCoverage({ ...sample, rpd: 4200, rpm: 6 });
  assert.equal(capped.safeMaxBatchesPerDay, 4200);
  assert.equal(capped.projectedAcceptedBalls, 21000);
  assert.equal(capped.projectedAcceptedPct, 60.76);
  assert.equal(
    estimateDailyCloudflareCoverage({ ...sample, rpd: 4200, rpm: 1 }).safeMaxBatchesPerDay,
    1440,
  );
  assert.equal(
    redactStrings('err acct123456 tok987654', ['acct123456', 'tok987654']),
    'err [REDACTED] [REDACTED]',
  );
  console.log('cloudflare-preflight self-test passed.');
}

async function main() {
  if (process.argv.includes('--self-test')) {
    await runSelfTest();
    return;
  }

  const fileMap = loadEnvFileNonDestructive(path.resolve('backend/.env'));
  const accountId = getEnv(fileMap, 'CLOUDFLARE_ACCOUNT_ID', '').trim();
  const apiToken = getEnv(fileMap, 'CLOUDFLARE_API_TOKEN', '').trim();
  const model = getEnv(
    fileMap,
    'CLOUDFLARE_AI_MODEL',
    '@cf/ibm-granite/granite-4.0-h-micro',
  ).trim();
  const maxOutputTokens = Math.min(
    1024,
    posInt(getEnv(fileMap, 'CLOUDFLARE_MAX_OUTPUT_TOKENS', '320'), 320),
  );
  const maxNeuronsPerDay = Math.min(
    10_000,
    posInt(getEnv(fileMap, 'CLOUDFLARE_MAX_NEURONS_PER_DAY', '8500'), 8500),
  );
  const inputNeuronsPer1M = posNum(
    getEnv(fileMap, 'CLOUDFLARE_INPUT_NEURONS_PER_1M', '1542'),
    1542,
  );
  const outputNeuronsPer1M = posNum(
    getEnv(fileMap, 'CLOUDFLARE_OUTPUT_NEURONS_PER_1M', '10158'),
    10_158,
  );
  const simIntervalMs = posInt(getEnv(fileMap, 'SIMULATOR_INTERVAL_MS', '2500'), 2500);
  const secrets = [accountId, apiToken];

  if (!accountId || !apiToken) {
    console.error(
      JSON.stringify(
        {
          scope: 'cloudflare-preflight',
          liveRequestCount: 0,
          authOk: null,
          hasAccountId: Boolean(accountId),
          hasApiToken: Boolean(apiToken),
          model,
          error:
            'Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN in environment/backend/.env',
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
    return;
  }

  const { createCloudflareProvider, cloudflareBatchFormat } =
    await import('../backend/dist/services/ai/cloudflare.client.js');
  const { validateCommentaryText, batchCommentaryOutputSchema } =
    await import('../backend/dist/services/ai/commentary.service.js');

  const provider = createCloudflareProvider({
    accountId,
    apiToken,
    model,
    enabled: true,
    maxOutputTokens,
    inputNeuronsPer1M,
    outputNeuronsPer1M,
  });

  const { systemInstruction, prompt, jsonSchema } = cloudflareBatchFormat(SAMPLE_BATCH);
  const timeoutMs = Math.min(
    30000,
    Math.max(500, posInt(getEnv(fileMap, 'CLOUDFLARE_AI_TIMEOUT_MS'), 10000)),
  );
  const request = {
    systemInstruction,
    prompt,
    timeoutMs,
    jsonSchema,
    commentaryBatch: SAMPLE_BATCH,
  };
  if (provider.estimateRequestNeurons(request) > maxNeuronsPerDay) {
    console.error('Cloudflare preflight skipped: one reservation exceeds daily cap.');
    process.exitCode = 1;
    return;
  }
  try {
    // Exactly ONE bounded live request (zero retries).
    const response = await provider.generateStructuredJson(request);

    let schemaValid = false;
    let acceptedCount = 0;
    let returnedCount = 0;
    const errorCodes = [];
    try {
      const parsed = batchCommentaryOutputSchema.safeParse(JSON.parse(response.rawText));
      if (!parsed.success) {
        errorCodes.push('invalid_schema');
      } else {
        const items = parsed.data.items;
        returnedCount = items.length;
        const unknown = items.some((item) => !SAMPLE_BATCH.some((ctx) => ctx.seq === item.seq));
        if (unknown) errorCodes.push('unexpected_batch_seq');
        schemaValid = !unknown && items.length === SAMPLE_BATCH.length;
        for (const ctx of SAMPLE_BATCH) {
          const matches = items.filter((it) => it.seq === ctx.seq);
          if (matches.length !== 1) {
            schemaValid = false;
            errorCodes.push(`seq_${ctx.seq}:${matches.length ? 'duplicate' : 'missing'}`);
            continue;
          }
          const rejection = validateCommentaryText(ctx, matches[0].text);
          if (rejection) errorCodes.push(`seq_${ctx.seq}:${rejection}`);
          else if (!unknown) acceptedCount++;
        }
      }
    } catch {
      errorCodes.push('malformed_json');
    }

    const usage = response.usage;
    const coverage = usage
      ? estimateDailyCloudflareCoverage({
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          batchSize: SAMPLE_BATCH.length,
          acceptedCount,
          rpm: posInt(getEnv(fileMap, 'CLOUDFLARE_AI_RPM'), 10),
          rpd: posInt(getEnv(fileMap, 'CLOUDFLARE_AI_RPD'), 1000),
          simIntervalMs,
          maxNeuronsPerDay,
          inputNeuronsPer1M,
          outputNeuronsPer1M,
        })
      : null;

    console.log(
      JSON.stringify(
        {
          scope: 'cloudflare-preflight',
          liveRequestCount: 1,
          authOk: true,
          model: response.model,
          latencyMs: response.latencyMs,
          promptChars: systemInstruction.length + prompt.length,
          batchFormat: 'keyed-v2',
          returnedCount,
          responseChars: response.responseChars ?? response.rawText.length,
          usage,
          schemaValid,
          acceptedCount,
          totalBalls: SAMPLE_BATCH.length,
          errorCodes,
          result:
            !schemaValid || !acceptedCount
              ? 'FAIL'
              : acceptedCount === SAMPLE_BATCH.length
                ? 'PASS'
                : 'PARTIAL',
          estimatedDailyCoverage: schemaValid && acceptedCount > 0 ? coverage : null,
          coverageNote:
            schemaValid && acceptedCount > 0
              ? 'Single sample only. Capacity assumes full batches.'
              : 'Unusable or incomplete sample. No sustainable coverage estimate.',
        },
        null,
        2,
      ),
    );
    if (!schemaValid || !acceptedCount) process.exitCode = 1;
  } catch (err) {
    const safeErr = redactStrings(err instanceof Error ? err.message : 'Unknown error', secrets);
    console.error(
      JSON.stringify(
        {
          scope: 'cloudflare-preflight',
          liveRequestCount: 1,
          authOk: /HTTP (401|403)/.test(safeErr) ? false : null,
          model,
          errorCode: err && typeof err === 'object' && 'code' in err ? err.code : 'UNKNOWN',
          error: safeErr,
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    await main();
  } catch {
    console.error(
      'Cloudflare preflight could not start. Check configuration and run npm run build.',
    );
    process.exitCode = 1;
  }
}
