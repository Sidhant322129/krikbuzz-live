import {
  formatOvers,
  calculateRunRate,
  type BoundaryType,
  type DeliveryEventInput,
  type ExtraType,
  type SecondaryExtraType,
  type WicketType,
} from '@krikbuzz/shared';
import type { PgPool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';

export interface MatchSummary {
  id: string;
  title: string;
  status: 'scheduled' | 'live' | 'completed';
  isDemo: boolean;
  oversPerInnings: number;
  lastSeq: number;
  currentCycleId: string | null;
  cycleNumber: number;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
}

export interface PersistedBall {
  id: string;
  matchId: string;
  matchCycleId: string;
  inningsId: string;
  inningsNumber: number;
  seq: number;
  overNumber: number;
  deliveryIndex: number;
  legalBallCount: number;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  secondaryExtraType: SecondaryExtraType;
  secondaryExtraRuns: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayerId: string | null;
  boundaryType: BoundaryType;
  freeHitDelivery: boolean;
  isLegalDelivery: boolean;
  bowledAt: string;
}

export interface PersistBallInput {
  matchId: string;
  matchCycleId: string;
  inningsId: string;
  delivery: DeliveryEventInput;
  overNumber: number;
  deliveryIndex: number;
  legalBallCount: number;
  totalRuns: number;
  isLegalDelivery: boolean;
  nextInningsRuns: number;
  nextInningsWickets: number;
  nextInningsLegalBalls: number;
  inningsCompleted: boolean;
}

export interface MatchRepository {
  listMatches(): Promise<MatchSummary[]>;
  getMatchById(matchId: string): Promise<MatchSummary | null>;
  getLastSeq(matchId: string): Promise<number | null>;
  getBallsSince(matchId: string, sinceSeq: number, limit?: number): Promise<PersistedBall[]>;
  getBallsRange(
    matchId: string,
    afterSeq: number,
    throughSeq: number,
    pageSize?: number,
  ): Promise<PersistedBall[]>;
  persistBallAtomically(input: PersistBallInput): Promise<PersistedBall>;
}

interface MatchSummaryRow {
  id: string;
  title: string;
  status: 'scheduled' | 'live' | 'completed';
  is_demo: boolean;
  overs_per_innings: number;
  last_seq: string;
  current_cycle_id: string | null;
  cycle_number: number | null;
  innings_number: number | null;
  total_runs: number | null;
  wickets: number | null;
  legal_balls: number | null;
}

interface BallRow {
  id: string;
  match_id: string;
  match_cycle_id: string;
  innings_id: string;
  innings_number: number | null;
  seq: string;
  over_number: number;
  delivery_index: number;
  legal_ball_count: number;
  striker_id: string;
  non_striker_id: string;
  bowler_id: string;
  batter_runs: number;
  extra_runs: number;
  extra_type: ExtraType;
  secondary_extra_type: SecondaryExtraType | null;
  secondary_extra_runs: number | null;
  total_runs: number;
  is_wicket: boolean;
  wicket_type: WicketType | null;
  dismissed_player_id: string | null;
  boundary_type: BoundaryType | null;
  free_hit_delivery: boolean | null;
  is_legal_delivery: boolean;
  bowled_at: Date;
}

function toSafeSeq(raw: string | number): number {
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new Error('Database sequence number exceeds safe integer bounds');
  }
  return num;
}

function mapMatchSummary(row: MatchSummaryRow): MatchSummary {
  const legalBalls = row.legal_balls ?? 0;
  const totalRuns = row.total_runs ?? 0;
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    isDemo: row.is_demo,
    oversPerInnings: row.overs_per_innings,
    lastSeq: toSafeSeq(row.last_seq),
    currentCycleId: row.current_cycle_id,
    cycleNumber: row.cycle_number ?? 1,
    inningsNumber: row.innings_number ?? 1,
    totalRuns,
    wickets: row.wickets ?? 0,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
  };
}

function mapBall(row: BallRow): PersistedBall {
  return {
    id: row.id,
    matchId: row.match_id,
    matchCycleId: row.match_cycle_id,
    inningsId: row.innings_id,
    inningsNumber: row.innings_number ?? 1,
    seq: toSafeSeq(row.seq),
    overNumber: row.over_number,
    deliveryIndex: row.delivery_index,
    legalBallCount: row.legal_ball_count,
    strikerId: row.striker_id,
    nonStrikerId: row.non_striker_id,
    bowlerId: row.bowler_id,
    batterRuns: row.batter_runs,
    extraRuns: row.extra_runs,
    extraType: row.extra_type,
    secondaryExtraType: row.secondary_extra_type ?? 'none',
    secondaryExtraRuns: row.secondary_extra_runs ?? 0,
    totalRuns: row.total_runs,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    dismissedPlayerId: row.dismissed_player_id,
    boundaryType: row.boundary_type ?? 'none',
    freeHitDelivery: Boolean(row.free_hit_delivery),
    isLegalDelivery: row.is_legal_delivery,
    bowledAt: row.bowled_at instanceof Date ? row.bowled_at.toISOString() : String(row.bowled_at),
  };
}

const MATCH_SUMMARY_SQL = `
  SELECT
    m.id,
    m.title,
    m.status,
    m.is_demo,
    m.overs_per_innings,
    m.last_seq,
    m.current_cycle_id,
    mc.cycle_number,
    i.innings_number,
    i.total_runs,
    i.wickets,
    i.legal_balls
  FROM matches m
  LEFT JOIN match_cycles mc ON mc.id = m.current_cycle_id
  LEFT JOIN LATERAL (
    SELECT innings_number, total_runs, wickets, legal_balls
    FROM innings
    WHERE match_cycle_id = mc.id
    ORDER BY (status = 'live') DESC, innings_number DESC
    LIMIT 1
  ) i ON TRUE
`;

export function createMatchRepository(pool: PgPool): MatchRepository {
  return {
    async listMatches(): Promise<MatchSummary[]> {
      const result = await pool.query<MatchSummaryRow>(
        `${MATCH_SUMMARY_SQL} ORDER BY m.is_demo DESC, m.created_at ASC`,
      );
      return result.rows.map(mapMatchSummary);
    },

    async getMatchById(matchId: string): Promise<MatchSummary | null> {
      const result = await pool.query<MatchSummaryRow>(`${MATCH_SUMMARY_SQL} WHERE m.id = $1`, [
        matchId,
      ]);
      const row = result.rows[0];
      return row ? mapMatchSummary(row) : null;
    },

    async getLastSeq(matchId: string): Promise<number | null> {
      const result = await pool.query<{ last_seq: string }>(
        'SELECT last_seq FROM matches WHERE id = $1',
        [matchId],
      );
      const row = result.rows[0];
      return row ? toSafeSeq(row.last_seq) : null;
    },

    async getBallsRange(
      matchId: string,
      afterSeq: number,
      throughSeq: number,
      pageSize: number = 200,
    ): Promise<PersistedBall[]> {
      const safePage = Math.min(Math.max(1, Math.floor(pageSize)), 500);
      const result = await pool.query<BallRow>(
        `SELECT b.*, i.innings_number
         FROM balls b
         JOIN innings i ON i.id = b.innings_id
         WHERE b.match_id = $1 AND b.seq > $2 AND b.seq <= $3
         ORDER BY b.seq ASC
         LIMIT $4`,
        [matchId, afterSeq, throughSeq, safePage],
      );
      return result.rows.map(mapBall);
    },

    async getBallsSince(
      matchId: string,
      sinceSeq: number,
      limit?: number,
    ): Promise<PersistedBall[]> {
      if (limit !== undefined) {
        const safeLimit = Math.max(1, Math.floor(limit));
        const result = await pool.query<BallRow>(
          `SELECT b.*, i.innings_number
           FROM balls b
           JOIN innings i ON i.id = b.innings_id
           WHERE b.match_id = $1 AND b.seq > $2
           ORDER BY b.seq ASC
           LIMIT $3`,
          [matchId, sinceSeq, safeLimit],
        );
        return result.rows.map(mapBall);
      }

      // Return complete replay history strictly after sinceSeq with no artificial 200-row cap.
      const result = await pool.query<BallRow>(
        `SELECT b.*, i.innings_number
         FROM balls b
         JOIN innings i ON i.id = b.innings_id
         WHERE b.match_id = $1 AND b.seq > $2
         ORDER BY b.seq ASC`,
        [matchId, sinceSeq],
      );
      return result.rows.map(mapBall);
    },

    async persistBallAtomically(input: PersistBallInput): Promise<PersistedBall> {
      return withTransaction(pool, async (client) => {
        // Atomically allocate strictly increasing sequence number for this match.
        const seqRes = await client.query<{ last_seq: string }>(
          `UPDATE matches
           SET last_seq = last_seq + 1, updated_at = NOW()
           WHERE id = $1
           RETURNING last_seq`,
          [input.matchId],
        );
        const allocatedSeq = seqRes.rows[0]?.last_seq;
        if (!allocatedSeq) {
          throw new Error(`Match not found: ${input.matchId}`);
        }

        const ballRes = await client.query<BallRow>(
          `INSERT INTO balls (
             match_id, match_cycle_id, innings_id, seq, over_number, delivery_index,
             legal_ball_count, striker_id, non_striker_id, bowler_id,
             batter_runs, extra_runs, extra_type, total_runs,
             is_wicket, wicket_type, dismissed_player_id, is_legal_delivery
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9, $10,
             $11, $12, $13, $14,
             $15, $16, $17, $18
           )
           RETURNING *`,
          [
            input.matchId,
            input.matchCycleId,
            input.inningsId,
            allocatedSeq,
            input.overNumber,
            input.deliveryIndex,
            input.legalBallCount,
            input.delivery.strikerId,
            input.delivery.nonStrikerId,
            input.delivery.bowlerId,
            input.delivery.batterRuns,
            input.delivery.extraRuns,
            input.delivery.extraType,
            input.totalRuns,
            Boolean(input.delivery.isWicket),
            input.delivery.wicketType ?? null,
            input.delivery.dismissedPlayerId ?? null,
            input.isLegalDelivery,
          ],
        );

        await client.query(
          `UPDATE innings
           SET total_runs = $1,
               wickets = $2,
               legal_balls = $3,
               status = $4,
               updated_at = NOW()
           WHERE id = $5`,
          [
            input.nextInningsRuns,
            input.nextInningsWickets,
            input.nextInningsLegalBalls,
            input.inningsCompleted ? 'completed' : 'live',
            input.inningsId,
          ],
        );

        const row = ballRes.rows[0];
        if (!row) {
          throw new Error('Failed to insert ball record');
        }
        return mapBall(row);
      });
    },
  };
}
