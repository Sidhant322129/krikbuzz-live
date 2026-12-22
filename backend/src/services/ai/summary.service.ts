import {
  calculateRunRate,
  formatOvers,
  type CatchUpSummaryResponse,
  type InningsSummariesResponse,
  type InningsSummary,
} from '@krikbuzz/shared';
import type { PgPool } from '../../db/pool.js';

export interface GroundedInningsFacts {
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  topScorerName: string | null;
  topScorerRuns: number;
  topBowlerName: string | null;
  topBowlerWickets: number;
  fours: number;
  sixes: number;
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

export interface SummaryService {
  listSummaries(matchId: string): Promise<InningsSummariesResponse>;
  getCatchUp(matchId: string, sinceSeq: number): Promise<CatchUpSummaryResponse>;
}

export function createSummaryService(pool: PgPool): SummaryService {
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

    async getCatchUp(matchId: string, sinceSeq: number): Promise<CatchUpSummaryResponse> {
      const mRes = await pool.query<{ last_seq: string; current_cycle_id: string | null }>(
        'SELECT last_seq, current_cycle_id FROM matches WHERE id = $1',
        [matchId],
      );
      const match = mRes.rows[0];
      if (!match) throw new Error(`MATCH_NOT_FOUND:${matchId}`);

      const toSeq = Number(match.last_seq);
      const fromSeq = Math.max(0, Math.min(Math.floor(sinceSeq), toSeq));

      if (!match.current_cycle_id || toSeq <= fromSeq) {
        return {
          matchId,
          cycleId: match.current_cycle_id,
          fromSeq,
          toSeq,
          ballsMissed: 0,
          runsScored: 0,
          wicketsFallen: 0,
          fours: 0,
          sixes: 0,
          summaryText: 'You are completely caught up.',
        };
      }

      const agg = await pool.query<{
        balls_missed: string;
        runs_scored: string;
        wickets_fallen: string;
        fours: string;
        sixes: string;
      }>(
        `SELECT
           COUNT(*)::text AS balls_missed,
           COALESCE(SUM(total_runs), 0)::text AS runs_scored,
           COALESCE(SUM(CASE WHEN is_wicket THEN 1 ELSE 0 END), 0)::text AS wickets_fallen,
           COALESCE(SUM(CASE WHEN boundary_type = 'four' THEN 1 ELSE 0 END), 0)::text AS fours,
           COALESCE(SUM(CASE WHEN boundary_type = 'six' THEN 1 ELSE 0 END), 0)::text AS sixes
         FROM balls
         WHERE match_id = $1
           AND match_cycle_id = $2
           AND seq > $3
           AND seq <= $4`,
        [matchId, match.current_cycle_id, fromSeq, toSeq],
      );

      const row = agg.rows[0]!;
      const ballsMissed = Number(row.balls_missed);
      const runsScored = Number(row.runs_scored);
      const wicketsFallen = Number(row.wickets_fallen);
      const fours = Number(row.fours);
      const sixes = Number(row.sixes);

      const summaryText =
        ballsMissed === 0
          ? 'You are completely caught up.'
          : `While away (${ballsMissed} ball${ballsMissed === 1 ? '' : 's'}): ${runsScored} runs, ${wicketsFallen} wicket${wicketsFallen === 1 ? '' : 's'}, ${fours} fours, ${sixes} sixes.`;

      return {
        matchId,
        cycleId: match.current_cycle_id,
        fromSeq,
        toSeq,
        ballsMissed,
        runsScored,
        wicketsFallen,
        fours,
        sixes,
        summaryText,
      };
    },
  };
}
