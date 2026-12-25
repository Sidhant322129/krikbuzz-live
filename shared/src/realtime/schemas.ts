import { z } from 'zod';

export const ballScoreSnapshotSchema = z.object({
  inningsNumber: z.number().int().min(1).max(2),
  totalRuns: z.number().int().min(0),
  wickets: z.number().int().min(0).max(10),
  legalBalls: z.number().int().min(0),
  overs: z.string(),
  runRate: z.number().finite().min(0),
});

export const ballWsMessageSchema = z.object({
  type: z.literal('ball'),
  matchId: z.string().min(1).max(64),
  seq: z
    .number()
    .int()
    .positive()
    .refine((n) => Number.isSafeInteger(n), 'Unsafe integer seq'),
  cycleId: z.string().min(1),
  inningsNumber: z.number().int().min(1).max(2),
  overNumber: z.number().int().min(0),
  deliveryIndex: z.number().int().positive(),
  legalBallCount: z.number().int().min(0).max(6),
  strikerId: z.string().min(1),
  nonStrikerId: z.string().min(1),
  bowlerId: z.string().min(1),
  batterRuns: z.number().int().min(0).max(6),
  extraRuns: z.number().int().min(0),
  extraType: z.enum(['none', 'wide', 'no_ball', 'bye', 'leg_bye']),
  secondaryExtraType: z.enum(['none', 'bye', 'leg_bye']).optional(),
  secondaryExtraRuns: z.number().int().min(0).optional(),
  totalRuns: z.number().int().min(0),
  isLegalDelivery: z.boolean(),
  isWicket: z.boolean(),
  wicketType: z.enum(['bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket']).nullable(),
  dismissedPlayerId: z.string().nullable(),
  boundaryType: z.enum(['none', 'four', 'six']).optional(),
  freeHitDelivery: z.boolean().optional(),
  bowledAt: z.string().min(1),
  committedAt: z.string().min(1).optional(),
  replayed: z.boolean(),
  score: ballScoreSnapshotSchema.optional(),
});

export function parseWsSinceParam(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return 0;
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < 0) return null;
  return num;
}
