import { z } from 'zod';

export const commentarySourceSchema = z.enum(['ai', 'fallback']);
export type CommentarySource = z.infer<typeof commentarySourceSchema>;

export const commentaryItemSchema = z.object({
  seq: z.number().int().positive(),
  matchId: z.string().min(1).max(64),
  cycleId: z.string().min(1),
  inningsNumber: z.number().int().min(1).max(2),
  overNumber: z.number().int().min(0),
  legalBallCount: z.number().int().min(0).max(6),
  totalRuns: z.number().int().min(0),
  isWicket: z.boolean(),
  boundaryType: z.enum(['none', 'four', 'six']).optional(),
  text: z.string().min(1).max(400),
  source: commentarySourceSchema,
  status: z.enum(['pending', 'generated', 'failed', 'fallback']),
  modelName: z.string().nullable(),
  bowledAt: z.string().min(1),
});

export type CommentaryItem = z.infer<typeof commentaryItemSchema>;

export interface CommentaryListResponse {
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly items: CommentaryItem[];
  readonly nextBeforeSeq: number | null;
}

export const commentaryReadyWsMessageSchema = z.object({
  type: z.literal('commentary_ready'),
  matchId: z.string().min(1).max(64),
  cycleId: z.string().min(1),
  seq: z.number().int().positive(),
  text: z.string().min(1).max(400),
  source: commentarySourceSchema,
});

export type CommentaryReadyWsMessage = z.infer<typeof commentaryReadyWsMessageSchema>;

export const askRequestSchema = z.strictObject({
  question: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length >= 2, 'Question is too short')
    .refine((s) => s.length <= 240, 'Question cannot exceed 240 characters'),
});

export type AskRequest = z.infer<typeof askRequestSchema>;

export const askIntentSchema = z.enum([
  'current_score',
  'top_scorer',
  'most_wickets',
  'current_run_rate',
  'required_run_rate',
  'target',
  'runs_needed',
  'balls_remaining',
  'boundary_count',
  'last_over',
  'wicket_timeline',
  'player_stats',
  'unsupported',
  'prompt_injection',
]);

export type AskIntent = z.infer<typeof askIntentSchema>;

export type AskAnswerSource = 'direct_db' | 'ai_assisted' | 'unsupported' | 'provider_unavailable';

export interface AskEvidence {
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly inningsNumber: number;
  readonly verifiedThroughSeq: number;
  readonly toolName: string;
  readonly refs: string[];
}

export interface AskResponse {
  readonly answer: string;
  readonly intent: AskIntent;
  readonly source: AskAnswerSource;
  readonly evidence: AskEvidence;
}
