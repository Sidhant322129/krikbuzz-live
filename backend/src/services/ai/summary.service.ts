import { z } from 'zod';
import {
  calculateRunRate,
  formatOvers,
  type CatchUpSegment,
  type CatchUpSettlement,
  type CatchUpSummaryResponse,
  type InningsSummariesResponse,
  type InningsSummary,
  type InningsSummaryReadyWsMessage,
} from '@krikbuzz/shared';
import type { PgPool } from '../../db/pool.js';
import type { AiProvider } from './ai.provider.js';
import type { AiQuotaManager } from './ai.quota.js';

export interface GroundedInningsFacts {
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  targetRuns?: number | null;
  extrasTotal?: number;
  topScorerName: string | null;
  topScorerRuns: number;
  topBowlerName: string | null;
  topBowlerWickets: number;
  fours: number;
  sixes: number;
}

export interface HighlightCandidate {
  readonly id: string;
  readonly text: string;
  readonly evidenceRef: string;
}

const highlightSelectionSchema = z.strictObject({
  selectedIds: z.array(z.string().min(1)).length(3),
});

/**
 * Pure allowlist builder for G2 innings highlights.
 * Every candidate is grounded in verified DB facts and carries an explicit evidenceRef.
 * Handles normal completion, all-out, early chase, and tiny 1-ball innings truthfully.
 */
export function buildInningsHighlightCandidates(facts: GroundedInningsFacts): HighlightCandidate[] {
  const n = facts.inningsNumber;
  const overs = formatOvers(facts.legalBalls);
  const crr = calculateRunRate(facts.totalRuns, facts.legalBalls).toFixed(2);
  const candidates: HighlightCandidate[] = [];

  const totalDetail =
    facts.wickets >= 10
      ? `Innings ${n} ended all out for ${facts.totalRuns} in ${overs} overs (RR ${crr}).`
      : facts.targetRuns && facts.totalRuns >= facts.targetRuns
        ? `Chased target ${facts.targetRuns} reaching ${facts.totalRuns}/${facts.wickets} in ${overs} overs (RR ${crr}).`
        : `Team total: ${facts.totalRuns}/${facts.wickets} in ${overs} overs (RR ${crr}).`;

  candidates.push({
    id: 'total',
    text: totalDetail,
    evidenceRef: `innings:${n}:total`,
  });

  candidates.push({
    id: 'boundaries',
    text: `Boundary count: ${facts.fours} four${facts.fours === 1 ? '' : 's'} and ${facts.sixes} six${facts.sixes === 1 ? '' : 'es'}.`,
    evidenceRef: `innings:${n}:boundaries`,
  });

  if (facts.topScorerName !== null && facts.topScorerRuns > 0) {
    candidates.push({
      id: 'top_batter',
      text: `Top batter: ${facts.topScorerName} with ${facts.topScorerRuns} run${facts.topScorerRuns === 1 ? '' : 's'}.`,
      evidenceRef: `innings:${n}:top_batter`,
    });
  } else {
    candidates.push({
      id: 'no_batter_runs',
      text: 'No individual batter runs were recorded in this innings.',
      evidenceRef: `innings:${n}:top_batter`,
    });
  }

  if (facts.topBowlerName !== null && facts.topBowlerWickets > 0) {
    candidates.push({
      id: 'top_bowler',
      text: `Top bowler: ${facts.topBowlerName} took ${facts.topBowlerWickets} wicket${facts.topBowlerWickets === 1 ? '' : 's'}.`,
      evidenceRef: `innings:${n}:top_bowler`,
    });
  } else {
    candidates.push({
      id: 'no_wickets',
      text: 'No wickets fell during this innings.',
      evidenceRef: `innings:${n}:top_bowler`,
    });
  }

  if (typeof facts.extrasTotal === 'number' && facts.extrasTotal > 0) {
    candidates.push({
      id: 'extras',
      text: `Extras conceded: ${facts.extrasTotal} run${facts.extrasTotal === 1 ? '' : 's'}.`,
      evidenceRef: `innings:${n}:extras`,
    });
  }

  return candidates;
}

export interface SummaryGenerationDeps {
  provider?: AiProvider | null;
  quotaManager?: AiQuotaManager | null;
  timeoutMs?: number;
}

/**
 * Selects EXACTLY 3 unique supported highlights from the verified allowlist.
 * Uses the LLM only to pick candidate IDs (zero hallucinated prose or numbers).
 * Validates strictly with Zod and falls back honestly when AI is disabled, out of budget, or invalid.
 */
export async function selectInningsHighlightsWithValidation(
  facts: GroundedInningsFacts,
  deps?: SummaryGenerationDeps,
): Promise<{
  summaryText: string;
  highlights: [string, string, string];
  evidenceRefs: [string, string, string];
  source: 'ai' | 'fallback';
  modelName: string | null;
}> {
  const candidates = buildInningsHighlightCandidates(facts);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const overs = formatOvers(facts.legalBalls);
  const crr = calculateRunRate(facts.totalRuns, facts.legalBalls).toFixed(2);
  const summaryText = `Innings ${facts.inningsNumber} finished at ${facts.totalRuns}/${facts.wickets} in ${overs} overs (RR ${crr}).`;

  const deterministicFallback = () => {
    const picked = [candidates[0]!, candidates[2]!, candidates[3]!];
    return {
      summaryText,
      highlights: [picked[0]!.text, picked[1]!.text, picked[2]!.text] as [string, string, string],
      evidenceRefs: [picked[0]!.evidenceRef, picked[1]!.evidenceRef, picked[2]!.evidenceRef] as [
        string,
        string,
        string,
      ],
      source: 'fallback' as const,
      modelName: null,
    };
  };

  const provider = deps?.provider ?? null;
  if (!provider || !provider.isConfigured) {
    return deterministicFallback();
  }

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (deps?.quotaManager) {
      const allowed = deps.quotaManager.tryConsumeAsync
        ? await deps.quotaManager.tryConsumeAsync('summary')
        : deps.quotaManager.tryConsume('summary');
      if (!allowed) {
        deps.quotaManager.recordFallback('summary');
        return deterministicFallback();
      }
    }

    try {
      const response = await provider.generateStructuredJson({
        systemInstruction:
          'Select EXACTLY 3 distinct candidate IDs that best summarize the innings. Return strict JSON {"selectedIds":["id1","id2","id3"]}. Only use IDs from the provided list.',
        prompt: JSON.stringify({
          inningsNumber: facts.inningsNumber,
          candidates: candidates.map((c) => ({ id: c.id, text: c.text })),
        }),
        timeoutMs: deps?.timeoutMs ?? 4000,
        jsonSchema: {
          type: 'object',
          properties: {
            selectedIds: {
              type: 'array',
              items: { type: 'string' },
              minItems: 3,
              maxItems: 3,
            },
          },
          required: ['selectedIds'],
          additionalProperties: false,
        },
      });

      const raw: unknown = JSON.parse(response.rawText);
      const parsed = highlightSelectionSchema.safeParse(raw);
      if (!parsed.success) {
        continue;
      }

      const uniqueIds = new Set(parsed.data.selectedIds);
      if (uniqueIds.size !== 3) {
        continue;
      }

      const selected = parsed.data.selectedIds.map((id) => byId.get(id));
      if (selected.some((c) => !c)) {
        continue;
      }

      const [c1, c2, c3] = selected as [HighlightCandidate, HighlightCandidate, HighlightCandidate];
      return {
        summaryText,
        highlights: [c1.text, c2.text, c3.text],
        evidenceRefs: [c1.evidenceRef, c2.evidenceRef, c3.evidenceRef],
        source: 'ai',
        modelName: response.model,
      };
    } catch {
      // Bounded retry then honest deterministic fallback.
    }
  }

  deps?.quotaManager?.recordFallback('summary');
  return deterministicFallback();
}

/**
 * Pure deterministic G2 summary builder.
 * Always produces EXACTLY 3 factually grounded highlights using verified stats only.
 */
export function buildGroundedInningsSummary(facts: GroundedInningsFacts): {
  summaryText: string;
  highlights: [string, string, string];
} {
  const overs = formatOvers(facts.legalBalls);
  const crr = calculateRunRate(facts.totalRuns, facts.legalBalls).toFixed(2);
  const summaryText = `Innings ${facts.inningsNumber} finished at ${facts.totalRuns}/${facts.wickets} in ${overs} overs (RR ${crr}).`;

  const h1 = `Team total: ${facts.totalRuns}/${facts.wickets} in ${overs} overs (${facts.fours} fours, ${facts.sixes} sixes).`;
  const h2 =
    facts.topScorerName !== null
      ? `Top batter: ${facts.topScorerName} with ${facts.topScorerRuns} runs.`
      : 'No individual batter runs recorded.';
  const h3 =
    facts.topBowlerName !== null && facts.topBowlerWickets > 0
      ? `Top bowler: ${facts.topBowlerName} took ${facts.topBowlerWickets} wicket${facts.topBowlerWickets === 1 ? '' : 's'}.`
      : 'No wickets fell in this innings.';

  return {
    summaryText,
    highlights: [h1, h2, h3],
  };
}

export interface CatchUpBallRecord {
  seq: number;
  cycleId: string;
  cycleNumber: number;
  inningsNumber: number;
  overNumber: number;
  totalRuns: number;
  batterRuns: number;
  boundaryType: 'none' | 'four' | 'six' | null;
  isWicket: boolean;
}

/**
 * Pure deterministic aggregator for "What Did I Miss?" replay ranges.
 * Splits stats cleanly by (cycleId, inningsNumber) so cycle rollovers and innings switches never mix.
 */
export function buildCatchUpFromBalls(input: {
  matchId: string;
  currentCycleId: string | null;
  fromSeq: number;
  toSeq: number;
  balls: readonly CatchUpBallRecord[];
  settlements?: CatchUpSettlement[];
}): CatchUpSummaryResponse {
  const sorted = [...input.balls]
    .filter((b) => b.seq > input.fromSeq && b.seq <= input.toSeq)
    .sort((a, b) => a.seq - b.seq);

  if (sorted.length === 0) {
    return {
      matchId: input.matchId,
      cycleId: input.currentCycleId,
      fromSeq: input.fromSeq,
      toSeq: input.toSeq,
      ballsMissed: 0,
      runsScored: 0,
      wicketsFallen: 0,
      fours: 0,
      sixes: 0,
      boundaries: 0,
      segments: [],
      missedDeliverySeqs: [],
      settlements: input.settlements ?? [],
      summaryText: 'You are completely caught up.',
    };
  }

  let runsScored = 0;
  let wicketsFallen = 0;
  let fours = 0;
  let sixes = 0;

  const segMap = new Map<string, CatchUpSegment>();
  const segOrder: string[] = [];

  for (const b of sorted) {
    const isFour = b.boundaryType === 'four' || (!b.boundaryType && b.batterRuns === 4);
    const isSix = b.boundaryType === 'six' || (!b.boundaryType && b.batterRuns === 6);

    runsScored += b.totalRuns;
    if (b.isWicket) wicketsFallen += 1;
    if (isFour) fours += 1;
    if (isSix) sixes += 1;

    const key = `${b.cycleId}:${b.inningsNumber}`;
    const existing = segMap.get(key);
    if (!existing) {
      segOrder.push(key);
      segMap.set(key, {
        cycleId: b.cycleId,
        cycleNumber: b.cycleNumber,
        inningsNumber: b.inningsNumber,
        fromSeq: b.seq,
        toSeq: b.seq,
        ballsMissed: 1,
        runsScored: b.totalRuns,
        wicketsFallen: b.isWicket ? 1 : 0,
        fours: isFour ? 1 : 0,
        sixes: isSix ? 1 : 0,
      });
    } else {
      segMap.set(key, {
        ...existing,
        toSeq: b.seq,
        ballsMissed: existing.ballsMissed + 1,
        runsScored: existing.runsScored + b.totalRuns,
        wicketsFallen: existing.wicketsFallen + (b.isWicket ? 1 : 0),
        fours: existing.fours + (isFour ? 1 : 0),
        sixes: existing.sixes + (isSix ? 1 : 0),
      });
    }
  }

  const ballsMissed = sorted.length;
  const boundaries = fours + sixes;
  const segments = segOrder.map((k) => segMap.get(k)!);
  const missedDeliverySeqs = sorted.slice(-50).map((b) => b.seq);
  const summaryText = `While away (${ballsMissed} ball${ballsMissed === 1 ? '' : 's'}): ${runsScored} runs, ${wicketsFallen} wicket${wicketsFallen === 1 ? '' : 's'}, ${boundaries} boundar${boundaries === 1 ? 'y' : 'ies'} (${sixes} six${sixes === 1 ? '' : 'es'}).`;

  return {
    matchId: input.matchId,
    cycleId: input.currentCycleId,
    fromSeq: input.fromSeq,
    toSeq: input.toSeq,
    ballsMissed,
    runsScored,
    wicketsFallen,
    fours,
    sixes,
    boundaries,
    segments,
    missedDeliverySeqs,
    settlements: input.settlements ?? [],
    summaryText,
  };
}

export interface CatchUpOptions {
  throughSeq?: number;
  userId?: string;
}

export interface EnsureSummaryResult {
  created: boolean;
  event?: InningsSummaryReadyWsMessage;
}

export interface SummaryService {
  listSummaries(matchId: string): Promise<InningsSummariesResponse>;
  getCatchUp(
    matchId: string,
    sinceSeq: number,
    options?: CatchUpOptions,
  ): Promise<CatchUpSummaryResponse>;
  ensureSummaryForInnings(matchId: string, inningsId: string): Promise<EnsureSummaryResult>;
  ensureMissingSummaries(matchId: string): Promise<InningsSummaryReadyWsMessage[]>;
}

export function createSummaryService(
  pool: PgPool,
  generationDeps?: SummaryGenerationDeps,
): SummaryService {
  return {
    async listSummaries(matchId: string): Promise<InningsSummariesResponse> {
      const mRes = await pool.query<{ current_cycle_id: string | null }>(
        'SELECT current_cycle_id FROM matches WHERE id = $1',
        [matchId],
      );
      const match = mRes.rows[0];
      if (!match) throw new Error(`MATCH_NOT_FOUND:${matchId}`);
      if (!match.current_cycle_id) {
        return { matchId, cycleId: null, summaries: [] };
      }

      const res = await pool.query<{
        innings_id: string;
        innings_number: number;
        total_runs: number;
        wickets: number;
        legal_balls: number;
        summary_text: string;
        highlights: [string, string, string];
        source: 'ai' | 'fallback';
        model_name: string | null;
        created_at: Date;
      }>(
        `SELECT
           s.innings_id,
           i.innings_number,
           i.total_runs,
           i.wickets,
           i.legal_balls,
           s.summary_text,
           s.highlights,
           s.source,
           s.model_name,
           s.created_at
         FROM innings_summaries s
         INNER JOIN innings i ON i.id = s.innings_id
         WHERE i.match_cycle_id = $1
         ORDER BY i.innings_number ASC`,
        [match.current_cycle_id],
      );

      const summaries: InningsSummary[] = res.rows.map((r) => ({
        inningsId: r.innings_id,
        inningsNumber: r.innings_number,
        totalRuns: r.total_runs,
        wickets: r.wickets,
        overs: formatOvers(r.legal_balls),
        summaryText: r.summary_text,
        highlights: r.highlights,
        source: r.source,
        modelName: r.model_name,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      }));

      return { matchId, cycleId: match.current_cycle_id, summaries };
    },

    async getCatchUp(
      matchId: string,
      sinceSeq: number,
      options?: CatchUpOptions,
    ): Promise<CatchUpSummaryResponse> {
      const mRes = await pool.query<{ last_seq: string; current_cycle_id: string | null }>(
        'SELECT last_seq, current_cycle_id FROM matches WHERE id = $1',
        [matchId],
      );
      const match = mRes.rows[0];
      if (!match) throw new Error(`MATCH_NOT_FOUND:${matchId}`);

      const maxSeq = Number(match.last_seq);
      const fromSeq = Math.max(0, Math.min(Math.floor(sinceSeq), maxSeq));
      const requestedTo =
        options?.throughSeq !== undefined ? Math.floor(options.throughSeq) : maxSeq;
      const toSeq = Math.max(fromSeq, Math.min(requestedTo, maxSeq));

      if (toSeq <= fromSeq) {
        return buildCatchUpFromBalls({
          matchId,
          currentCycleId: match.current_cycle_id,
          fromSeq,
          toSeq,
          balls: [],
          settlements: [],
        });
      }

      const ballsRes = await pool.query<{
        seq: string;
        match_cycle_id: string;
        cycle_number: number;
        innings_number: number;
        over_number: number;
        total_runs: number;
        batter_runs: number;
        boundary_type: 'none' | 'four' | 'six' | null;
        is_wicket: boolean;
      }>(
        `SELECT
           b.seq,
           b.match_cycle_id,
           mc.cycle_number,
           i.innings_number,
           b.over_number,
           b.total_runs,
           b.batter_runs,
           b.boundary_type,
           b.is_wicket
         FROM balls b
         INNER JOIN innings i ON i.id = b.innings_id
         INNER JOIN match_cycles mc ON mc.id = b.match_cycle_id
         WHERE b.match_id = $1
           AND b.seq > $2
           AND b.seq <= $3
         ORDER BY b.seq ASC`,
        [matchId, fromSeq, toSeq],
      );

      const balls: CatchUpBallRecord[] = ballsRes.rows.map((r) => ({
        seq: Number(r.seq),
        cycleId: r.match_cycle_id,
        cycleNumber: r.cycle_number,
        inningsNumber: r.innings_number,
        overNumber: r.over_number,
        totalRuns: r.total_runs,
        batterRuns: r.batter_runs,
        boundaryType: r.boundary_type,
        isWicket: r.is_wicket,
      }));

      // Include ONLY the authenticated user's own verified prediction settlements overlapping missed overs.
      let settlements: CatchUpSettlement[] = [];
      if (options?.userId && balls.length > 0) {
        const scopeMap = new Map<
          string,
          { cycleId: string; inningsNumber: number; overs: Set<number> }
        >();
        for (const b of balls) {
          const k = `${b.cycleId}:${b.inningsNumber}`;
          const entry = scopeMap.get(k) ?? {
            cycleId: b.cycleId,
            inningsNumber: b.inningsNumber,
            overs: new Set<number>(),
          };
          entry.overs.add(b.overNumber);
          scopeMap.set(k, entry);
        }

        const predRes = await pool.query<{
          id: string;
          match_cycle_id: string;
          innings_number: number;
          over_number: number;
          bucket: '0-5' | '6-10' | '11+';
          actual_runs: number;
          awarded_points: 0 | 3 | 10;
          settled_at: Date;
        }>(
          `SELECT
             id, match_cycle_id, innings_number, over_number,
             bucket, actual_runs, awarded_points, settled_at
           FROM predictions
           WHERE match_id = $1
             AND user_id = $2
             AND status = 'settled'
           ORDER BY settled_at ASC`,
          [matchId, options.userId],
        );

        settlements = predRes.rows
          .filter((p) => {
            const scope = scopeMap.get(`${p.match_cycle_id}:${p.innings_number}`);
            return scope ? scope.overs.has(p.over_number) : false;
          })
          .map((p) => ({
            predictionId: p.id,
            cycleId: p.match_cycle_id,
            inningsNumber: p.innings_number,
            overNumber: p.over_number,
            bucket: p.bucket,
            actualRuns: p.actual_runs,
            awardedPoints: p.awarded_points,
            settledAt:
              p.settled_at instanceof Date ? p.settled_at.toISOString() : String(p.settled_at),
          }));
      }

      return buildCatchUpFromBalls({
        matchId,
        currentCycleId: match.current_cycle_id,
        fromSeq,
        toSeq,
        balls,
        settlements,
      });
    },

    async ensureSummaryForInnings(
      matchId: string,
      inningsId: string,
    ): Promise<EnsureSummaryResult> {
      const existing = await pool.query<{ innings_id: string }>(
        'SELECT innings_id FROM innings_summaries WHERE innings_id = $1',
        [inningsId],
      );
      if (existing.rows.length > 0) {
        return { created: false };
      }

      const innRes = await pool.query<{
        id: string;
        match_cycle_id: string;
        innings_number: 1 | 2;
        total_runs: number;
        wickets: number;
        legal_balls: number;
        target_runs: number | null;
      }>(
        `SELECT i.id, i.match_cycle_id, i.innings_number, i.total_runs, i.wickets, i.legal_balls, i.target_runs
         FROM innings i
         INNER JOIN match_cycles mc ON mc.id = i.match_cycle_id
         WHERE i.id = $1 AND mc.match_id = $2`,
        [inningsId, matchId],
      );
      const inn = innRes.rows[0];
      if (!inn) {
        return { created: false };
      }

      const [aggRes, topBatterRes, topBowlerRes] = await Promise.all([
        pool.query<{ fours: string; sixes: string; extras_total: string }>(
          `SELECT
             COALESCE(SUM(CASE WHEN boundary_type = 'four' THEN 1 ELSE 0 END), 0)::text AS fours,
             COALESCE(SUM(CASE WHEN boundary_type = 'six' THEN 1 ELSE 0 END), 0)::text AS sixes,
             COALESCE(SUM(extra_runs), 0)::text AS extras_total
           FROM balls
           WHERE innings_id = $1`,
          [inningsId],
        ),
        pool.query<{ name: string; runs: string }>(
          `SELECT p.name, SUM(b.batter_runs)::text AS runs
           FROM balls b
           INNER JOIN players p ON p.id = b.striker_id
           WHERE b.innings_id = $1
           GROUP BY p.id, p.name
           ORDER BY SUM(b.batter_runs) DESC, p.name ASC
           LIMIT 1`,
          [inningsId],
        ),
        pool.query<{ name: string; wickets: string }>(
          `SELECT p.name, COUNT(*)::text AS wickets
           FROM balls b
           INNER JOIN players p ON p.id = b.bowler_id
           WHERE b.innings_id = $1
             AND b.is_wicket = TRUE
             AND b.wicket_type <> 'run_out'
           GROUP BY p.id, p.name
           ORDER BY COUNT(*) DESC, p.name ASC
           LIMIT 1`,
          [inningsId],
        ),
      ]);

      const facts: GroundedInningsFacts = {
        inningsNumber: inn.innings_number,
        totalRuns: inn.total_runs,
        wickets: inn.wickets,
        legalBalls: inn.legal_balls,
        targetRuns: inn.target_runs,
        extrasTotal: Number(aggRes.rows[0]?.extras_total ?? 0),
        fours: Number(aggRes.rows[0]?.fours ?? 0),
        sixes: Number(aggRes.rows[0]?.sixes ?? 0),
        topScorerName: topBatterRes.rows[0]?.name ?? null,
        topScorerRuns: Number(topBatterRes.rows[0]?.runs ?? 0),
        topBowlerName: topBowlerRes.rows[0]?.name ?? null,
        topBowlerWickets: Number(topBowlerRes.rows[0]?.wickets ?? 0),
      };

      const generated = await selectInningsHighlightsWithValidation(facts, generationDeps);

      const insRes = await pool.query<{ innings_id: string }>(
        `INSERT INTO innings_summaries (innings_id, summary_text, highlights, source, model_name)
         VALUES ($1, $2, $3::jsonb, $4, $5)
         ON CONFLICT (innings_id) DO NOTHING
         RETURNING innings_id`,
        [
          inningsId,
          generated.summaryText,
          JSON.stringify(generated.highlights),
          generated.source,
          generated.modelName,
        ],
      );

      if (insRes.rows.length === 0) {
        return { created: false };
      }

      return {
        created: true,
        event: {
          type: 'innings_summary_ready',
          matchId,
          cycleId: inn.match_cycle_id,
          inningsId,
          inningsNumber: inn.innings_number,
          source: generated.source,
        },
      };
    },

    async ensureMissingSummaries(matchId: string): Promise<InningsSummaryReadyWsMessage[]> {
      const res = await pool.query<{ id: string }>(
        `SELECT i.id
         FROM innings i
         INNER JOIN match_cycles mc ON mc.id = i.match_cycle_id
         LEFT JOIN innings_summaries s ON s.innings_id = i.id
         WHERE mc.match_id = $1
           AND i.status = 'completed'
           AND s.innings_id IS NULL
         ORDER BY i.updated_at ASC
         LIMIT 5`,
        [matchId],
      );

      const events: InningsSummaryReadyWsMessage[] = [];
      for (const row of res.rows) {
        const result = await this.ensureSummaryForInnings(matchId, row.id);
        if (result.created && result.event) {
          events.push(result.event);
        }
      }
      return events;
    },
  };
}
