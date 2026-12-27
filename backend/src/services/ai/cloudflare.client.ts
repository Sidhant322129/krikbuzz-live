import type { CommentaryContext } from './commentary.service.js';
import { AiServiceError } from './ai.errors.js';
import type {
  AiProvider,
  AiStructuredRequest,
  AiStructuredResponse,
  AiTokenUsage,
  ProviderInvocationStats,
} from './ai.provider.js';

export const DEFAULT_CLOUDFLARE_MODEL = '@cf/ibm-granite/granite-4.0-h-micro';
// Published Cloudflare Workers AI neuron pricing for @cf/ibm-granite/granite-4.0-h-micro:
// 1,542 neurons / 1M input tokens ($0.017/1M) and 10,158 neurons / 1M output tokens ($0.112/1M).
export const DEFAULT_CLOUDFLARE_INPUT_NEURONS_PER_1M = 1542;
export const DEFAULT_CLOUDFLARE_OUTPUT_NEURONS_PER_1M = 10_158;
export const DEFAULT_CLOUDFLARE_FREE_NEURONS_PER_DAY = 10_000;

export interface CloudflareUsageStats {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedNeurons: number;
  usageReportedResponses: number;
  usageEstimatedResponses: number;
  inputNeuronsPer1M: number;
  outputNeuronsPer1M: number;
}

export interface CloudflareAiProvider extends AiProvider {
  getUsageStats(): CloudflareUsageStats;
  estimateRequestNeurons(request: AiStructuredRequest): number;
}

export interface CloudflareClientOptions {
  accountId?: string;
  apiToken?: string;
  model?: string;
  enabled: boolean;
  /** Override base URL strictly for loopback test stubs (defaults to https://api.cloudflare.com). */
  baseUrl?: string;
  /** Allow plain HTTP strictly on loopback hosts (127.0.0.1 / localhost / ::1) for tests. */
  allowLoopbackHttp?: boolean;
  maxOutputTokens?: number;
  inputNeuronsPer1M?: number;
  outputNeuronsPer1M?: number;
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
}

function sanitizeSecrets(message: string, accountId?: string, apiToken?: string): string {
  let out = message;
  if (apiToken) out = out.replaceAll(apiToken, '[REDACTED]');
  if (accountId) out = out.replaceAll(accountId, '[REDACTED]');
  return out;
}

export function resolveCloudflareRunUrl(options: {
  accountId: string;
  model: string;
  baseUrl?: string;
  allowLoopbackHttp?: boolean;
}): string {
  const cleanAccountId = options.accountId.trim();
  const cleanModel = options.model.trim();
  if (!cleanAccountId || !cleanModel) {
    throw new Error('Cloudflare account ID and model are required');
  }
  if (!/^[A-Za-z0-9@._/-]+$/.test(cleanModel) || cleanModel.includes('..')) {
    throw new Error('CLOUDFLARE_AI_MODEL contains invalid characters');
  }
  if (!/^[A-Za-z0-9-]+$/.test(cleanAccountId)) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID format is invalid');
  }

  const rawBase = (options.baseUrl ?? 'https://api.cloudflare.com').trim();
  let parsed: URL;
  try {
    parsed = new URL(rawBase);
  } catch {
    throw new Error('Cloudflare AI base URL is invalid');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Cloudflare AI base URL must not contain embedded credentials');
  }
  if (parsed.protocol === 'https:') {
    if (parsed.origin !== 'https://api.cloudflare.com')
      throw new Error('Unexpected Cloudflare API origin');
  } else if (
    parsed.protocol === 'http:' &&
    options.allowLoopbackHttp &&
    isLoopbackHost(parsed.hostname)
  ) {
    // Loopback test stub only.
  } else {
    throw new Error('Cloudflare AI base URL must use HTTPS');
  }

  const basePath = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = `${basePath}/client/v4/accounts/${encodeURIComponent(cleanAccountId)}/ai/run/${cleanModel}`;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

export function calculateCloudflareNeurons(
  promptTokens: number,
  completionTokens: number,
  inputNeuronsPer1M: number = DEFAULT_CLOUDFLARE_INPUT_NEURONS_PER_1M,
  outputNeuronsPer1M: number = DEFAULT_CLOUDFLARE_OUTPUT_NEURONS_PER_1M,
): number {
  const inTokens = Math.max(0, promptTokens);
  const outTokens = Math.max(0, completionTokens);
  const neurons = (inTokens * inputNeuronsPer1M + outTokens * outputNeuronsPer1M) / 1_000_000;
  return Number(neurons.toFixed(6));
}

function approxTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 3.5));
}

function extractRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const secs = Number(headerVal.trim());
  if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1000, 60_000);
  return undefined;
}

interface ParsedCloudflareBody {
  rawText: string;
  usage: AiTokenUsage;
}

function parseCloudflarePayload(
  body: Record<string, unknown>,
  requestPromptChars: number,
  inputRate: number,
  outputRate: number,
): ParsedCloudflareBody | null {
  const resultObj =
    body.result && typeof body.result === 'object'
      ? (body.result as Record<string, unknown>)
      : null;

  let rawText = '';
  const responseField = resultObj?.response;
  if (typeof responseField === 'string') {
    rawText = responseField;
  } else if (responseField && typeof responseField === 'object') {
    rawText = JSON.stringify(responseField);
  } else {
    const choices =
      (resultObj?.choices as Array<{ message?: { content?: unknown } }> | undefined) ??
      (body.choices as Array<{ message?: { content?: unknown } }> | undefined);
    const content = choices?.[0]?.message?.content;
    if (typeof content === 'string') {
      rawText = content;
    } else if (content && typeof content === 'object') {
      rawText = JSON.stringify(content);
    }
  }

  if (!rawText.trim()) {
    return null;
  }

  const usageObj =
    resultObj?.usage && typeof resultObj.usage === 'object'
      ? (resultObj.usage as Record<string, unknown>)
      : body.usage && typeof body.usage === 'object'
        ? (body.usage as Record<string, unknown>)
        : null;

  const reportedPrompt = Number(usageObj?.prompt_tokens);
  const reportedCompletion = Number(usageObj?.completion_tokens);
  const reportedTotal = Number(usageObj?.total_tokens);

  if (
    Number.isSafeInteger(reportedPrompt) &&
    reportedPrompt > 0 &&
    Number.isSafeInteger(reportedCompletion) &&
    reportedCompletion > 0
  ) {
    const totalTokens =
      Number.isSafeInteger(reportedTotal) && reportedTotal === reportedPrompt + reportedCompletion
        ? reportedTotal
        : reportedPrompt + reportedCompletion;
    return {
      rawText,
      usage: {
        promptTokens: Math.round(reportedPrompt),
        completionTokens: Math.round(reportedCompletion),
        totalTokens: Math.round(totalTokens),
        estimatedNeurons: calculateCloudflareNeurons(
          reportedPrompt,
          reportedCompletion,
          inputRate,
          outputRate,
        ),
        usageSource: 'reported',
      },
    };
  }

  const promptTokens = Math.max(1, Math.ceil(requestPromptChars / 3.5));
  const completionTokens = approxTokens(rawText);
  return {
    rawText,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      estimatedNeurons: calculateCloudflareNeurons(
        promptTokens,
        completionTokens,
        inputRate,
        outputRate,
      ),
      usageSource: 'estimated',
    },
  };
}

/** Concise grounded input->output examples showing natural varied prose instead of echoed JSON/labels. */
export const CLOUDFLARE_STYLE_EXAMPLES = [
  {
    input: { batter: 'Akash', bowler: 'Nikhil', outcome: 'dot ball', runs: 0 },
    output: 'Nikhil keeps Akash quiet with a tidy dot ball.',
  },
  {
    input: { batter: 'Akash', bowler: 'Nikhil', outcome: 'single', runs: 1 },
    output: 'Akash pushes a quick single off Nikhil.',
  },
  {
    input: { batter: 'Akash', bowler: 'Nikhil', outcome: 'six', runs: 6 },
    output: 'Akash clears the rope for a huge six off Nikhil!',
  },
  {
    input: {
      batter: 'Akash',
      bowler: 'Nikhil',
      outcome: 'wicket',
      dismissed: 'Akash',
      how: 'bowled',
    },
    output: 'WICKET! Nikhil bowls Akash cleanly.',
  },
] as const;

export interface CloudflareBallFact {
  batter: string;
  bowler: string;
  outcome: string;
  runs?: number;
  extras?: number;
  secondaryExtra?: string;
  secondaryExtras?: number;
  dismissed?: string;
  how?: string;
  freeHit?: true;
}

/**
 * Builds structured JSON ball facts (never prose templates like "batter: X, bowler: Y, result: Z")
 * so small models cannot mirror labeled strings verbatim into the commentary output.
 */
export function cloudflareBatchFormat(batch: readonly CommentaryContext[]) {
  const keys = batch.map((_, index) => 'b' + (index + 1));
  const facts = batch.map((ball, index) => {
    const fact: CloudflareBallFact = {
      batter: ball.batterName,
      bowler: ball.bowlerName,
      outcome: 'dot ball',
    };
    if (ball.freeHitDelivery) fact.freeHit = true;

    if (ball.isWicket) {
      fact.outcome = 'wicket';
      fact.dismissed = ball.dismissedPlayerName || ball.batterName;
      fact.how = (ball.wicketType ?? 'out').replace('_', ' ');
      if (ball.totalRuns > 0) fact.runs = ball.totalRuns;
    } else if (ball.extraType !== 'none') {
      fact.outcome = ball.extraType.replace('_', ' ');
      fact.extras = ball.extraRuns;
      if (
        ball.secondaryExtraType &&
        ball.secondaryExtraType !== 'none' &&
        (ball.secondaryExtraRuns ?? 0) > 0
      ) {
        fact.secondaryExtra = ball.secondaryExtraType.replace('_', ' ');
        fact.secondaryExtras = ball.secondaryExtraRuns;
      }
      if (ball.batterRuns > 0) fact.runs = ball.batterRuns;
    } else if (ball.boundaryType === 'six' || ball.batterRuns === 6) {
      fact.outcome = 'six';
      fact.runs = ball.batterRuns;
    } else if (ball.boundaryType === 'four' || ball.batterRuns === 4) {
      fact.outcome = 'four';
      fact.runs = ball.batterRuns;
    } else if (ball.batterRuns === 1) {
      fact.outcome = 'single';
      fact.runs = 1;
    } else if (ball.batterRuns > 1) {
      fact.outcome = ball.batterRuns === 2 ? 'two runs' : ball.batterRuns + ' runs';
      fact.runs = ball.batterRuns;
    } else {
      fact.outcome = 'dot ball';
      fact.runs = 0;
    }
    return [keys[index], fact];
  });

  const exampleLines = CLOUDFLARE_STYLE_EXAMPLES.map((ex) => {
    const label =
      ex.input.outcome === 'wicket'
        ? `${ex.input.batter}/${ex.input.bowler} w:${ex.input.how}`
        : `${ex.input.batter}/${ex.input.bowler} ${ex.input.outcome}`;
    return `${label}=>"${ex.output}"`;
  }).join('\n');

  return {
    keys,
    systemInstruction:
      `Write ${batch.length} cricket lines (5-9 words). JSON keys: ${keys.join(',')}.\n` +
      `Batter hits/scores; bowler bowls/concedes/dismisses. Run out: name only out player. Wicket: state the dismissal method (how). No JSON/labels (batter:,bowler:,result:). No invented speed/style (well-disguised,pace,spin), shot direction, fielders, overs, scores, or milestones.\n` +
      `Examples:\n${exampleLines}`,
    prompt: JSON.stringify(Object.fromEntries(facts)),
    jsonSchema: {
      type: 'object',
      properties: Object.fromEntries(keys.map((key) => [key, { type: 'string' }])),
      required: keys,
      additionalProperties: false,
    },
  };
}

/**
 * Checks whether a flat JSON object string contains duplicate top-level property names
 * without being fooled by colons or quotes embedded inside commentary prose strings.
 */
function hasDuplicateTopLevelKeys(raw: string): boolean {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let lastString: string | null = null;
  let expectingKey = false;
  const seenKeys = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      if (depth === 1 && expectingKey) {
        let j = i + 1;
        let esc = false;
        while (j < raw.length) {
          const c = raw[j]!;
          if (esc) esc = false;
          else if (c === '\\') esc = true;
          else if (c === '"') break;
          j += 1;
        }
        try {
          lastString = JSON.parse(raw.slice(i, j + 1)) as string;
        } catch {
          return true;
        }
        i = j;
        inString = false;
      }
      continue;
    }
    if (ch === '{') {
      depth += 1;
      if (depth === 1) expectingKey = true;
    } else if (ch === '}') {
      depth -= 1;
    } else if (ch === ':' && depth === 1 && expectingKey && lastString !== null) {
      if (seenKeys.has(lastString)) return true;
      seenKeys.add(lastString);
      lastString = null;
      expectingKey = false;
    } else if (ch === ',' && depth === 1) {
      expectingKey = true;
    }
  }
  return false;
}

// Convert only recognized fields, without synthesizing text or guessing the order.
// Leave malformed responses billable, but never let them reach the UI as generated lines.
function unpackBatch(
  raw: string,
  batch: readonly CommentaryContext[],
  keys: readonly string[],
): string {
  try {
    if (hasDuplicateTopLevelKeys(raw)) return 'null';
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'null';
    const fields = Object.entries(parsed);
    const items = [];
    for (const [key, text] of fields) {
      const ball = batch[keys.indexOf(key)];
      if (!ball || typeof text !== 'string') return 'null';
      items.push({ seq: ball.seq, text });
    }
    return JSON.stringify({ items });
  } catch {
    return 'null';
  }
}

/**
 * Backend-only Cloudflare Workers AI REST adapter.
 * - Intended STRICTLY for allowlisted ball-fact commentary (never chat/PII/Ask questions).
 * - Uses official /client/v4/accounts/:id/ai/run/:model endpoint with Bearer auth.
 * - Enforces HTTPS (except loopback test stubs), redirect: 'error', and AbortController timeout.
 * - Redacts account ID and API token from all error messages, logs, and telemetry.
 */
export function createCloudflareProvider(options: CloudflareClientOptions): CloudflareAiProvider {
  const model = options.model?.trim() || DEFAULT_CLOUDFLARE_MODEL;
  const maxOutputTokens = Math.min(Math.max(32, Math.floor(options.maxOutputTokens ?? 320)), 1024);
  const inputNeuronsPer1M = options.inputNeuronsPer1M ?? DEFAULT_CLOUDFLARE_INPUT_NEURONS_PER_1M;
  const outputNeuronsPer1M = options.outputNeuronsPer1M ?? DEFAULT_CLOUDFLARE_OUTPUT_NEURONS_PER_1M;

  let endpointUrl: string | null = null;
  if (options.enabled && options.accountId && options.apiToken && model) {
    endpointUrl = resolveCloudflareRunUrl({
      accountId: options.accountId,
      model,
      baseUrl: options.baseUrl,
      allowLoopbackHttp: Boolean(options.allowLoopbackHttp),
    });
  }

  const isConfigured = Boolean(endpointUrl && options.apiToken && options.accountId && model);
  let invocations = 0;
  let successes = 0;
  let failures = 0;
  let totalLatencyMs = 0;
  let maxLatencyMs = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let estimatedNeurons = 0;
  let usageReportedResponses = 0;
  let usageEstimatedResponses = 0;

  return {
    name: 'cloudflare',
    model,
    isConfigured,

    getInvocationStats(): ProviderInvocationStats {
      return { invocations, successes, failures, totalLatencyMs, maxLatencyMs };
    },

    getUsageStats(): CloudflareUsageStats {
      return {
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedNeurons: Number(estimatedNeurons.toFixed(6)),
        usageReportedResponses,
        usageEstimatedResponses,
        inputNeuronsPer1M,
        outputNeuronsPer1M,
      };
    },

    estimateRequestNeurons(request: AiStructuredRequest): number {
      // Hold enough for byte-level tokenization, role overhead, and bounded batch output.
      const wire = request.commentaryBatch
        ? cloudflareBatchFormat(request.commentaryBatch)
        : request;
      const effectiveMaxTokens = request.commentaryBatch
        ? Math.min(maxOutputTokens, Math.max(80, request.commentaryBatch.length * 36))
        : maxOutputTokens;
      const inputBound =
        Buffer.byteLength(wire.systemInstruction) +
        Buffer.byteLength(wire.prompt) +
        Buffer.byteLength(JSON.stringify(wire.jsonSchema ?? {})) +
        128;
      return calculateCloudflareNeurons(
        inputBound,
        effectiveMaxTokens,
        inputNeuronsPer1M,
        outputNeuronsPer1M,
      );
    },

    async generateStructuredJson(request: AiStructuredRequest): Promise<AiStructuredResponse> {
      if (!isConfigured || !endpointUrl || !options.apiToken) {
        throw new AiServiceError(
          'AI_DISABLED',
          'Cloudflare Workers AI provider is not configured',
          false,
        );
      }

      invocations += 1;
      const start = performance.now();
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, request.timeoutMs);
      timer.unref?.();

      const batchFormat = request.commentaryBatch
        ? cloudflareBatchFormat(request.commentaryBatch)
        : null;
      const wire = batchFormat ?? request;
      const effectiveMaxTokens = request.commentaryBatch
        ? Math.min(maxOutputTokens, Math.max(80, request.commentaryBatch.length * 36))
        : maxOutputTokens;
      const payload: Record<string, unknown> = {
        messages: [
          { role: 'system', content: wire.systemInstruction },
          { role: 'user', content: wire.prompt },
        ],
        temperature: 0,
        max_tokens: effectiveMaxTokens,
        response_format: wire.jsonSchema
          ? { type: 'json_schema', json_schema: wire.jsonSchema }
          : { type: 'json_object' },
      };

      try {
        const res = await fetch(endpointUrl, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${options.apiToken}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (res.status === 429) {
          failures += 1;
          throw new AiServiceError(
            'AI_RATE_LIMITED',
            'Cloudflare Workers AI returned HTTP 429',
            true,
            extractRetryAfterMs(res.headers.get('retry-after')) ?? 5000,
          );
        }

        if (res.status >= 500) {
          failures += 1;
          throw new AiServiceError(
            'AI_PROVIDER_ERROR',
            `Cloudflare Workers AI returned HTTP ${res.status}`,
            true,
          );
        }

        if (!res.ok) {
          failures += 1;
          throw new AiServiceError(
            'AI_PROVIDER_ERROR',
            `Cloudflare Workers AI returned HTTP ${res.status}`,
            false,
          );
        }

        let body: Record<string, unknown>;
        try {
          body = (await res.json()) as Record<string, unknown>;
        } catch (error) {
          if (controller.signal.aborted) throw error;
          failures += 1;
          throw new AiServiceError(
            'AI_MALFORMED_RESPONSE',
            'Cloudflare Workers AI returned invalid JSON envelope',
            false,
          );
        }

        if (!body || typeof body !== 'object') {
          failures += 1;
          throw new AiServiceError('AI_MALFORMED_RESPONSE', 'Invalid Cloudflare response');
        }
        if (body.success === false) {
          failures += 1;
          const errArr = Array.isArray(body.errors)
            ? (body.errors as Array<{ code?: number }>)
            : [];
          const code = errArr[0]?.code;
          throw new AiServiceError(
            'AI_PROVIDER_ERROR',
            `Cloudflare Workers AI rejected request${typeof code === 'number' ? ` (code ${code})` : ''}`,
            false,
          );
        }

        const parsed = parseCloudflarePayload(
          body,
          wire.systemInstruction.length + wire.prompt.length,
          inputNeuronsPer1M,
          outputNeuronsPer1M,
        );
        if (!parsed) {
          failures += 1;
          throw new AiServiceError(
            'AI_MALFORMED_RESPONSE',
            'Empty or missing response from Cloudflare Workers AI',
            false,
          );
        }

        promptTokens += parsed.usage.promptTokens;
        completionTokens += parsed.usage.completionTokens;
        totalTokens += parsed.usage.totalTokens;
        estimatedNeurons += parsed.usage.estimatedNeurons;
        if (parsed.usage.usageSource === 'reported') usageReportedResponses += 1;
        else usageEstimatedResponses += 1;
        successes += 1;

        return {
          rawText:
            batchFormat && request.commentaryBatch
              ? unpackBatch(parsed.rawText, request.commentaryBatch, batchFormat.keys)
              : parsed.rawText,
          model: `cloudflare:${model}`,
          latencyMs: Number((performance.now() - start).toFixed(2)),
          usage: parsed.usage,
          responseChars: parsed.rawText.length,
        };
      } catch (err) {
        if (err instanceof AiServiceError) throw err;
        failures += 1;
        if (timedOut || controller.signal.aborted) {
          throw new AiServiceError(
            'AI_TIMEOUT',
            'Cloudflare Workers AI request timed out and was cancelled',
            true,
          );
        }
        const safeMsg = sanitizeSecrets(
          err instanceof Error ? err.message : 'Cloudflare Workers AI error',
          options.accountId,
          options.apiToken,
        );
        throw new AiServiceError('AI_PROVIDER_ERROR', safeMsg, true);
      } finally {
        clearTimeout(timer);
        const latencyMs = Number((performance.now() - start).toFixed(2));
        totalLatencyMs += latencyMs;
        maxLatencyMs = Math.max(maxLatencyMs, latencyMs);
      }
    },
  };
}
