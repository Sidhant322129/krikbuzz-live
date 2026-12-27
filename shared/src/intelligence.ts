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
  asOfSeq: z
    .number()
    .int()
    .positive()
    .refine((n) => Number.isSafeInteger(n), 'Unsafe integer seq')
    .optional(),
});

export type AskRequest = z.infer<typeof askRequestSchema>;

export const askIntentSchema = z.enum([
  'current_score',
  'current_batters',
  'current_striker',
  'non_striker',
  'current_bowler',
  'current_partnership',
  'highest_partnership',
  'top_scorer',
  'highest_strike_rate',
  'most_fours',
  'most_sixes',
  'most_wickets',
  'best_economy',
  'current_run_rate',
  'required_run_rate',
  'target',
  'runs_needed',
  'balls_remaining',
  'wickets_remaining',
  'chase_status',
  'batting_team',
  'bowling_team',
  'boundary_count',
  'extras',
  'last_over',
  'last_delivery',
  'last_n_balls_summary',
  'last_wicket',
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
  readonly overs?: string;
  readonly verifiedThroughSeq: number;
  readonly asOfSeq?: number | null;
  readonly isHistorical?: boolean;
  readonly scopeLabel?: string;
  readonly toolName: string;
  readonly refs: string[];
}

export interface AskResponse {
  readonly answer: string;
  readonly intent: AskIntent;
  readonly source: AskAnswerSource;
  readonly evidence: AskEvidence;
}

export const inningsSummaryHighlightSchema = z.string().min(4).max(200);

export const inningsSummarySchema = z.object({
  inningsId: z.string().min(1),
  inningsNumber: z.number().int().min(1).max(2),
  totalRuns: z.number().int().min(0),
  wickets: z.number().int().min(0).max(10),
  overs: z.string().min(1),
  summaryText: z.string().min(4).max(400),
  highlights: z.tuple([
    inningsSummaryHighlightSchema,
    inningsSummaryHighlightSchema,
    inningsSummaryHighlightSchema,
  ]),
  source: z.enum(['ai', 'fallback']),
  modelName: z.string().nullable(),
  createdAt: z.string().min(1),
});

export type InningsSummary = z.infer<typeof inningsSummarySchema>;

export const inningsSummaryReadyWsMessageSchema = z.object({
  type: z.literal('innings_summary_ready'),
  matchId: z.string().min(1).max(64),
  cycleId: z.string().min(1),
  inningsId: z.string().min(1),
  inningsNumber: z.number().int().min(1).max(2),
  source: z.enum(['ai', 'fallback']),
});

export type InningsSummaryReadyWsMessage = z.infer<typeof inningsSummaryReadyWsMessageSchema>;

export interface InningsSummariesResponse {
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly summaries: InningsSummary[];
}

export interface CatchUpSegment {
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly inningsNumber: number;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly ballsMissed: number;
  readonly runsScored: number;
  readonly wicketsFallen: number;
  readonly fours: number;
  readonly sixes: number;
}

export interface CatchUpSettlement {
  readonly predictionId: string;
  readonly cycleId: string;
  readonly inningsNumber: number;
  readonly overNumber: number;
  readonly bucket: '0-5' | '6-10' | '11+';
  readonly actualRuns: number;
  readonly awardedPoints: 0 | 3 | 10;
  readonly settledAt: string;
}

export interface CatchUpSummaryResponse {
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly ballsMissed: number;
  readonly runsScored: number;
  readonly wicketsFallen: number;
  readonly fours: number;
  readonly sixes: number;
  readonly boundaries: number;
  readonly segments: CatchUpSegment[];
  readonly missedDeliverySeqs: number[];
  readonly settlements: CatchUpSettlement[];
  readonly summaryText: string;
}

export interface SnapshotDeliveryDetail {
  readonly seq: number;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly inningsNumber: 1 | 2;
  readonly overNumber: number;
  readonly deliveryIndex: number;
  readonly legalBallCount: number;
  readonly strikerName: string;
  readonly nonStrikerName: string;
  readonly bowlerName: string;
  readonly dismissedPlayerName: string | null;
  readonly batterRuns: number;
  readonly extraRuns: number;
  readonly extraType: 'none' | 'wide' | 'no_ball' | 'bye' | 'leg_bye';
  readonly secondaryExtraType: 'none' | 'bye' | 'leg_bye';
  readonly secondaryExtraRuns: number;
  readonly totalRuns: number;
  readonly isLegalDelivery: boolean;
  readonly isWicket: boolean;
  readonly wicketType: string | null;
  readonly boundaryType: 'none' | 'four' | 'six';
  readonly freeHitDelivery: boolean;
  readonly bowledAt: string;
  readonly commentaryText: string;
  readonly commentarySource: CommentarySource;
}

export interface SnapshotBatterSummary {
  readonly playerId: string;
  readonly name: string;
  readonly runs: number;
  readonly ballsFaced: number;
  readonly fours: number;
  readonly sixes: number;
  readonly strikeRate: number;
}

export interface SnapshotBowlerSummary {
  readonly playerId: string;
  readonly name: string;
  readonly overs: string;
  readonly runsConceded: number;
  readonly wickets: number;
  readonly economy: number;
}

export interface HistoricalSnapshotResponse {
  readonly matchId: string;
  readonly title: string;
  readonly seq: number;
  readonly liveLastSeq: number;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly isCurrentCycle: boolean;
  readonly inningsNumber: 1 | 2;
  readonly battingTeamCode: string;
  readonly bowlingTeamCode: string;
  readonly totalRuns: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly runRate: number;
  readonly targetRuns: number | null;
  readonly requiredRunRate: number | null;
  readonly battersAtCrease: SnapshotBatterSummary[];
  readonly currentBowler: SnapshotBowlerSummary | null;
  readonly partnership: {
    readonly runs: number;
    readonly balls: number;
    readonly batter1Name: string;
    readonly batter2Name: string;
  } | null;
  readonly delivery: SnapshotDeliveryDetail;
}
