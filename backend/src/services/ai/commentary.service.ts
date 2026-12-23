import { z } from 'zod';
import type { BoundaryType, CommentarySource, ExtraType, WicketType } from '@krikbuzz/shared';
import type { Logger } from '../../utils/logger.js';
import { AiCircuitBreaker, type AiProvider } from './ai.provider.js';
import { AiQuotaManager } from './ai.quota.js';

export interface CommentaryContext {
  readonly matchId: string;
  readonly cycleId: string;
  readonly seq: number;
  readonly inningsNumber: number;
  readonly overNumber: number;
  readonly legalBallCount: number;
  readonly batterName: string;
  readonly bowlerName: string;
  readonly batterRuns: number;
  readonly extraRuns: number;
  readonly extraType: ExtraType;
  readonly totalRuns: number;
  readonly isWicket: boolean;
  readonly wicketType: WicketType | null;
  readonly dismissedPlayerName?: string | null;
  readonly boundaryType: BoundaryType;
  readonly freeHitDelivery: boolean;
}

const commentaryJsonSchema = {
  type: 'object',
  properties: {
    text: { type: 'string' },
  },
  required: ['text'],
};

const commentaryOutputSchema = z.strictObject({
  text: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length >= 6 && s.length <= 240, 'Commentary length out of range'),
});

const batchCommentaryJsonSchema = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          seq: { type: 'integer' },
          text: { type: 'string' },
        },
        required: ['seq', 'text'],
      },
    },
  },
  required: ['items'],
};

const batchCommentaryOutputSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      seq: z.number().int().positive(),
      text: z
        .string()
        .transform((s) => s.trim())
        .refine((s) => s.length >= 6 && s.length <= 240, 'Commentary length out of range'),
    }),
  ),
});

const BATCH_COMMENTARY_SYSTEM_INSTRUCTION = `You are a concise, factually grounded cricket commentator.
For EACH delivery in the input array, write ONE vivid but strictly factual sentence describing ONLY that delivery's verified data.
Return ONLY JSON: {"items":[{"seq":<seq>,"text":"..."}]}. Include every input seq exactly once.
NEVER invent bowling speed, shot direction, pitch condition, weather, crowd reaction, fielding positions, player emotions, historical records, or future events.`;

/**
 * Shared factual validator for both single-delivery and batched AI commentary.
 * Returns null if grounded and valid, otherwise a concise rejection errorCode.
 */
export function validateCommentaryText(ctx: CommentaryContext, text: string): string | null {
  if (FORBIDDEN_HALLUCINATIONS.test(text)) {
    return 'hallucinated_fact';
  }
  if (!ctx.isWicket && /\b(wicket|dismissed|bowled out)\b/i.test(text)) {
    return 'contradicted_wicket';
  }
  if (ctx.boundaryType !== 'six' && ctx.batterRuns !== 6 && /\bsix\b/i.test(text)) {
    return 'contradicted_boundary';
  }
  if (ctx.boundaryType !== 'four' && ctx.batterRuns !== 4 && /\bfour\b/i.test(text)) {
    return 'contradicted_boundary';
  }
  if (
    ctx.isWicket &&
    ctx.wicketType === 'run_out' &&
    new RegExp(
      `dismissed by\\s+${ctx.bowlerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      'i',
    ).test(text)
  ) {
    return 'run_out_attributed_to_bowler';
  }
  if (
    ctx.isWicket &&
    ctx.wicketType === 'run_out' &&
    ctx.dismissedPlayerName &&
    !text.toLowerCase().includes(ctx.dismissedPlayerName.toLowerCase())
  ) {
    return 'missing_dismissed_player';
  }
  if (ctx.isWicket && !/\b(wicket|out|dismiss|bowled|caught|lbw|run out|stumped)\b/i.test(text)) {
    return 'missing_wicket_fact';
  }
  return null;
}

const COMMENTARY_SYSTEM_INSTRUCTION = `You are a concise, factually grounded cricket commentator.
Write ONE vivid but strictly factual sentence describing ONLY the verified delivery data provided.
NEVER invent bowling speed, shot direction, pitch condition, weather, crowd reaction, fielding positions, player emotions, historical records, or future events.
Respond ONLY with JSON: {"text": "..."}.`;

const FORBIDDEN_HALLUCINATIONS =
  /\b(\d+\s*(?:km\/h|kph|mph)|sunny|rain|crowd\s+roars|pitch\s+is\s+turning)\b/i;

/**
 * Deterministic, factually grounded fallback commentary for every delivery type.
 * Explicitly stored and surfaced with source: 'fallback' — never disguised as AI output.
 */
export function buildFallbackCommentary(ctx: CommentaryContext): string {
  const ballLabel = `${ctx.overNumber}.${ctx.legalBallCount}`;
  const fhPrefix = ctx.freeHitDelivery ? 'Free hit! ' : '';

  if (ctx.isWicket) {
    const victim = ctx.dismissedPlayerName || ctx.batterName;
    if (ctx.wicketType === 'run_out') {
      return `${fhPrefix}${ballLabel}: WICKET! ${victim} is run out.`;
    }
    const how = ctx.wicketType ? ctx.wicketType.replace('_', ' ') : 'out';
    return `${fhPrefix}${ballLabel}: WICKET! ${ctx.bowlerName} dismisses ${victim} (${how}).`;
  }
  if (ctx.extraType === 'wide') {
    return `${fhPrefix}${ballLabel}: Wide from ${ctx.bowlerName}, ${ctx.totalRuns} extra run${ctx.totalRuns === 1 ? '' : 's'} added.`;
  }
  if (ctx.extraType === 'no_ball') {
    return `${fhPrefix}${ballLabel}: No-ball from ${ctx.bowlerName}! ${ctx.totalRuns} run${ctx.totalRuns === 1 ? '' : 's'} off the delivery.`;
  }
  if (ctx.extraType === 'bye' || ctx.extraType === 'leg_bye') {
    const label = ctx.extraType === 'bye' ? 'Bye' : 'Leg-bye';
    return `${fhPrefix}${ballLabel}: ${ctx.totalRuns} ${label.toLowerCase()} run${ctx.totalRuns === 1 ? '' : 's'} off ${ctx.bowlerName}.`;
  }
  if (ctx.boundaryType === 'six' || ctx.batterRuns === 6) {
    return `${fhPrefix}${ballLabel}: SIX! ${ctx.batterName} clears the rope off ${ctx.bowlerName}.`;
  }
  if (ctx.boundaryType === 'four' || ctx.batterRuns === 4) {
    return `${fhPrefix}${ballLabel}: FOUR! ${ctx.batterName} finds the boundary off ${ctx.bowlerName}.`;
  }
  if (ctx.batterRuns === 0) {
    return `${fhPrefix}${ballLabel}: Dot ball, ${ctx.bowlerName} keeps ${ctx.batterName} quiet.`;
  }
  if (ctx.batterRuns === 1) {
    return `${fhPrefix}${ballLabel}: Single taken by ${ctx.batterName} off ${ctx.bowlerName}.`;
  }
  return `${fhPrefix}${ballLabel}: ${ctx.batterRuns} runs scored by ${ctx.batterName} off ${ctx.bowlerName}.`;
}

export interface GeneratedCommentaryResult {
  readonly text: string;
  readonly source: CommentarySource;
  readonly status: 'generated' | 'fallback';
  readonly modelName: string | null;
  readonly errorCode: string | null;
}

export interface CommentaryService {
  generateForDelivery(ctx: CommentaryContext): Promise<GeneratedCommentaryResult>;
  generateForBatch(
    contexts: readonly CommentaryContext[],
  ): Promise<Map<number, GeneratedCommentaryResult>>;
}

export function createCommentaryService(options: {
  provider: AiProvider;
  quotaManager: AiQuotaManager;
  logger: Logger;
  timeoutMs?: number;
  circuitBreaker?: AiCircuitBreaker;
}): CommentaryService {
  const timeoutMs = options.timeoutMs ?? 5000;
  const breaker = options.circuitBreaker ?? new AiCircuitBreaker();

  return {
    async generateForDelivery(ctx: CommentaryContext): Promise<GeneratedCommentaryResult> {
      const fallback = (errorCode: string): GeneratedCommentaryResult => {
        options.quotaManager.recordFallback('commentary');
        return {
          text: buildFallbackCommentary(ctx),
          source: 'fallback',
          status: 'fallback',
          modelName: null,
          errorCode,
        };
      };

      if (!options.provider.isConfigured) {
        return fallback('provider_disabled');
      }
      if (!options.quotaManager.tryConsume('commentary')) {
        return fallback('quota_exhausted');
      }
      if (!breaker.canRequest()) {
        return fallback('circuit_open');
      }

      try {
        const prompt = JSON.stringify({
          over: `${ctx.overNumber}.${ctx.legalBallCount}`,
          innings: ctx.inningsNumber,
          batter: ctx.batterName,
          bowler: ctx.bowlerName,
          ...(ctx.isWicket ? { dismissedPlayer: ctx.dismissedPlayerName || ctx.batterName } : {}),
          batterRuns: ctx.batterRuns,
          extraType: ctx.extraType,
          extraRuns: ctx.extraRuns,
          totalRuns: ctx.totalRuns,
          isWicket: ctx.isWicket,
          wicketType: ctx.wicketType,
          boundaryType: ctx.boundaryType,
          freeHit: ctx.freeHitDelivery,
        });

        const response = await options.provider.generateStructuredJson({
          systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
          prompt,
          timeoutMs,
          jsonSchema: commentaryJsonSchema,
        });

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(response.rawText);
        } catch {
          return fallback('malformed_json');
        }

        const validated = commentaryOutputSchema.safeParse(parsedJson);
        if (!validated.success) {
          return fallback('invalid_schema');
        }

        const text = validated.data.text;
        const rejection = validateCommentaryText(ctx, text);
        if (rejection) {
          return fallback(rejection);
        }

        breaker.recordSuccess();
        return {
          text,
          source: 'ai',
          status: 'generated',
          modelName: response.model,
          errorCode: null,
        };
      } catch (err) {
        breaker.recordFailure();
        options.logger.warn('Commentary AI failed; using explicit fallback', {
          matchId: ctx.matchId,
          seq: ctx.seq,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        return fallback('provider_error');
      }
    },

    async generateForBatch(
      contexts: readonly CommentaryContext[],
    ): Promise<Map<number, GeneratedCommentaryResult>> {
      const results = new Map<number, GeneratedCommentaryResult>();
      if (contexts.length === 0) return results;

      const fillAllFallback = (errorCode: string): Map<number, GeneratedCommentaryResult> => {
        for (const ctx of contexts) {
          options.quotaManager.recordFallback('commentary');
          results.set(ctx.seq, {
            text: buildFallbackCommentary(ctx),
            source: 'fallback',
            status: 'fallback',
            modelName: null,
            errorCode,
          });
        }
        return results;
      };

      if (!options.provider.isConfigured) {
        return fillAllFallback('provider_disabled');
      }
      if (!options.quotaManager.tryConsume('commentary')) {
        return fillAllFallback('quota_exhausted');
      }
      if (!breaker.canRequest()) {
        return fillAllFallback('circuit_open');
      }

      try {
        const prompt = JSON.stringify({
          deliveries: contexts.map((ctx) => ({
            seq: ctx.seq,
            over: `${ctx.overNumber}.${ctx.legalBallCount}`,
            innings: ctx.inningsNumber,
            batter: ctx.batterName,
            bowler: ctx.bowlerName,
            ...(ctx.isWicket ? { dismissedPlayer: ctx.dismissedPlayerName || ctx.batterName } : {}),
            batterRuns: ctx.batterRuns,
            extraType: ctx.extraType,
            extraRuns: ctx.extraRuns,
            totalRuns: ctx.totalRuns,
            isWicket: ctx.isWicket,
            wicketType: ctx.wicketType,
            boundaryType: ctx.boundaryType,
            freeHit: ctx.freeHitDelivery,
          })),
        });

        const response = await options.provider.generateStructuredJson({
          systemInstruction: BATCH_COMMENTARY_SYSTEM_INSTRUCTION,
          prompt,
          timeoutMs,
          jsonSchema: batchCommentaryJsonSchema,
        });

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(response.rawText);
        } catch {
          return fillAllFallback('malformed_json');
        }

        const validated = batchCommentaryOutputSchema.safeParse(parsedJson);
        if (!validated.success) {
          return fillAllFallback('invalid_schema');
        }

        breaker.recordSuccess();
        const bySeq = new Map(validated.data.items.map((item) => [item.seq, item.text]));

        for (const ctx of contexts) {
          const text = bySeq.get(ctx.seq);
          if (!text) {
            options.quotaManager.recordFallback('commentary');
            results.set(ctx.seq, {
              text: buildFallbackCommentary(ctx),
              source: 'fallback',
              status: 'fallback',
              modelName: null,
              errorCode: 'missing_batch_item',
            });
            continue;
          }

          const rejection = validateCommentaryText(ctx, text);
          if (rejection) {
            options.quotaManager.recordFallback('commentary');
            results.set(ctx.seq, {
              text: buildFallbackCommentary(ctx),
              source: 'fallback',
              status: 'fallback',
              modelName: null,
              errorCode: rejection,
            });
            continue;
          }

          results.set(ctx.seq, {
            text,
            source: 'ai',
            status: 'generated',
            modelName: response.model,
            errorCode: null,
          });
        }

        return results;
      } catch (err) {
        breaker.recordFailure();
        options.logger.warn('Batched commentary AI failed; using explicit fallbacks', {
          count: contexts.length,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        return fillAllFallback('provider_error');
      }
    },
  };
}
