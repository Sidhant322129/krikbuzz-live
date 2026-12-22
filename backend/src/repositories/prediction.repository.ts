import {
  buildPredictionDistribution,
  calculatePredictionStreaks,
  getRunsBucket,
  type CreatePredictionRequest,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type MatchState,
  type MyPredictionsResponse,
  type PredictionBucket,
  type PredictionDistribution,
  type PredictionRecord,
  type PredictionStatus,
} from '@krikbuzz/shared';
import type { PgPool, PgPoolClient } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';

export class PredictionDomainError extends Error {
  constructor(
    public readonly statusCode: 400 | 401 | 403 | 404 | 409 | 503,
    message: string,
    public readonly code: string = 'PREDICTION_ERROR',
  ) {
    super(message);
    this.name = 'PredictionDomainError';
  }
}

interface PredictionRow {
  id: string;
  user_id: string;
  match_id: string;
  match_cycle_id: string;
  innings_number: 1 | 2;
  over_number: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actual_runs: number | null;
  awarded_points: 0 | 3 | 10 | null;
  settled_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface LockedMatchForPrediction {
  id: string;
  status: 'scheduled' | 'live' | 'completed';
  overs_per_innings: number;
  current_cycle_id: string | null;
  current_state: MatchState | null;
}

interface ActiveCycleInfo {
  cycleId: string;
  cycleNumber: number;
  oversPerInnings: number;
  currentState: MatchState | null;
}

function mapPredictionRow(row: PredictionRow): PredictionRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    matchCycleId: row.match_cycle_id,
    inningsNumber: row.innings_number,
    overNumber: row.over_number,
    bucket: row.bucket,
    status: row.status,
    actualRuns: row.actual_runs,
    awardedPoints: row.awarded_points,
    settledAt:
      row.settled_at instanceof Date ? row.settled_at.toISOString() : (row.settled_at ?? null),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

function computeEligibility(
  oversPerInnings: number,
  state: MatchState | null,
): {
  currentInningsNumber: 1 | 2;
  currentOverNumber: number;
  currentOverDeliveryEvents: number;
  locked: boolean;
  eligibleOverNumber: number | null;
} {
  if (!state || !state.currentInnings) {
    return {
      currentInningsNumber: 1,
      currentOverNumber: 0,
      currentOverDeliveryEvents: 0,
      locked: false,
      eligibleOverNumber: 0,
    };
  }
  const inn = state.currentInnings;
  const currentOverNumber = inn.currentOver.overNumber;
  const deliveryEvents = inn.currentOver.deliveryEvents;
  const locked = deliveryEvents > 0;
  const candidate = locked ? currentOverNumber + 1 : currentOverNumber;
  const eligibleOverNumber = candidate < oversPerInnings ? candidate : null;

  return {
    currentInningsNumber: inn.inningsNumber,
    currentOverNumber,
    currentOverDeliveryEvents: deliveryEvents,
    locked,
    eligibleOverNumber,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === '23505'
  );
}

/**
 * Locks pending predictions for an over inside the simulator's FOR UPDATE transaction
 * immediately when OVER_STARTED fires (including wide or no-ball first deliveries).
 */
export async function lockOverPredictionsInTx(
  client: PgPoolClient,
  params: {
    cycleId: string;
    inningsNumber: 1 | 2;
    overNumber: number;
  },
): Promise<{ lockedCount: number; distribution: PredictionDistribution }> {
  const lockedRes = await client.query<{ id: string }>(
    `UPDATE predictions
     SET status = 'locked',
         updated_at = NOW()
     WHERE match_cycle_id = $1
       AND innings_number = $2
       AND over_number = $3
       AND status = 'pending'
     RETURNING id`,
    [params.cycleId, params.inningsNumber, params.overNumber],
  );

  const distRes = await client.query<{ bucket: PredictionBucket; cnt: string }>(
    `SELECT bucket, COUNT(*)::text AS cnt
     FROM predictions
     WHERE match_cycle_id = $1
       AND innings_number = $2
       AND over_number = $3
       AND status IN ('locked', 'settled')
     GROUP BY bucket`,
    [params.cycleId, params.inningsNumber, params.overNumber],
  );

  const counts: Record<PredictionBucket, number> = { '0-5': 0, '6-10': 0, '11+': 0 };
  for (const row of distRes.rows) {
    counts[row.bucket] = Number(row.cnt);
  }

  return {
    lockedCount: lockedRes.rowCount ?? lockedRes.rows.length,
    distribution: buildPredictionDistribution(params.inningsNumber, params.overNumber, counts),
  };
}

/**
 * Set-based, idempotent settlement executed inside the simulator's FOR UPDATE transaction.
 * Because of `status IN ('pending', 'locked')`, repeated settlement calls update 0 rows
 * and can never double-award points.
 */
export async function settleOverPredictionsInTx(
  client: PgPoolClient,
  params: {
    cycleId: string;
    inningsNumber: 1 | 2;
    overNumber: number;
    actualRuns: number;
  },
): Promise<{
  settledCount: number;
  exactCount: number;
  adjacentCount: number;
  actualBucket: PredictionBucket;
}> {
  const actualBucket = getRunsBucket(params.actualRuns);
  const res = await client.query<{ awarded_points: number }>(
    `WITH actual AS (
       SELECT $4::int AS runs, $5::text AS actual_bucket
     )
     UPDATE predictions p
     SET status = 'settled',
         actual_runs = a.runs,
         awarded_points = CASE
           WHEN p.bucket = a.actual_bucket THEN 10
           WHEN (p.bucket = '0-5' AND a.actual_bucket = '6-10')
             OR (p.bucket = '6-10' AND a.actual_bucket IN ('0-5', '11+'))
             OR (p.bucket = '11+' AND a.actual_bucket = '6-10') THEN 3
           ELSE 0
         END,
         settled_at = NOW(),
         updated_at = NOW()
     FROM actual a
     WHERE p.match_cycle_id = $1
       AND p.innings_number = $2
       AND p.over_number = $3
       AND p.status IN ('pending', 'locked')
     RETURNING p.awarded_points`,
    [params.cycleId, params.inningsNumber, params.overNumber, params.actualRuns, actualBucket],
  );

  let exactCount = 0;
  let adjacentCount = 0;
  for (const row of res.rows) {
    if (row.awarded_points === 10) exactCount += 1;
    else if (row.awarded_points === 3) adjacentCount += 1;
  }

  return {
    settledCount: res.rowCount ?? res.rows.length,
    exactCount,
    adjacentCount,
    actualBucket,
  };
}

/**
 * Computes the authoritative leaderboard for a specific match cycle using deterministic tie-breaking.
 * Never selects or exposes emails, password hashes, JWTs or private roles.
 */
export async function queryLeaderboardForCycle(
  queryable: Pick<PgPool, 'query'> | Pick<PgPoolClient, 'query'>,
  cycleId: string,
): Promise<LeaderboardEntry[]> {
  const res = await queryable.query<{
    user_id: string;
    display_name: string;
    awarded_points: number;
  }>(
    `SELECT
       p.user_id,
       u.name AS display_name,
       p.awarded_points
     FROM predictions p
     INNER JOIN users u ON u.id = p.user_id
     WHERE p.match_cycle_id = $1
       AND p.status = 'settled'
     ORDER BY p.settled_at ASC, p.innings_number ASC, p.over_number ASC, p.id ASC`,
    [cycleId],
  );

  const byUser = new Map<string, { displayName: string; points: number[] }>();
  for (const row of res.rows) {
    const existing = byUser.get(row.user_id);
    if (existing) {
      existing.points.push(row.awarded_points);
    } else {
      byUser.set(row.user_id, { displayName: row.display_name, points: [row.awarded_points] });
    }
  }

  const entries: Omit<LeaderboardEntry, 'rank'>[] = [];
  for (const [userId, data] of byUser.entries()) {
    const settledPredictions = data.points.length;
    let totalPoints = 0;
    let exactPredictions = 0;
    let adjacentPredictions = 0;
    for (const pts of data.points) {
      totalPoints += pts;
      if (pts === 10) exactPredictions += 1;
      else if (pts === 3) adjacentPredictions += 1;
    }
    const accuracyPercentage =
      settledPredictions > 0
        ? Number(((exactPredictions * 100) / settledPredictions).toFixed(1))
        : 0;
    const { currentStreak, bestStreak } = calculatePredictionStreaks(data.points);
    entries.push({
      userId,
      displayName: data.displayName,
      totalPoints,
      settledPredictions,
      exactPredictions,
      adjacentPredictions,
      accuracyPercentage,
      currentStreak,
      bestStreak,
    });
  }

  entries.sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.exactPredictions !== a.exactPredictions) return b.exactPredictions - a.exactPredictions;
    if (b.accuracyPercentage !== a.accuracyPercentage) {
      return b.accuracyPercentage - a.accuracyPercentage;
    }
    if (b.bestStreak !== a.bestStreak) return b.bestStreak - a.bestStreak;
    const nameCmp = a.displayName.localeCompare(b.displayName);
    if (nameCmp !== 0) return nameCmp;
    return a.userId.localeCompare(b.userId);
  });

  return entries.map((entry, idx) => ({ rank: idx + 1, ...entry }));
}

export interface PredictionRepository {
  createPrediction(
    userId: string,
    matchId: string,
    input: CreatePredictionRequest,
  ): Promise<PredictionRecord>;
  getLeaderboard(matchId: string): Promise<LeaderboardResponse>;
  getMyPredictions(userId: string, matchId: string): Promise<MyPredictionsResponse>;
}

async function getActiveCycleInfo(pool: PgPool, matchId: string): Promise<ActiveCycleInfo | null> {
  const res = await pool.query<{
    id: string;
    overs_per_innings: number;
    current_cycle_id: string | null;
    cycle_number: number | null;
    current_state: MatchState | null;
  }>(
    `SELECT
       m.id,
       m.overs_per_innings,
       m.current_cycle_id,
       mc.cycle_number,
       m.current_state
     FROM matches m
     LEFT JOIN match_cycles mc ON mc.id = m.current_cycle_id
     WHERE m.id = $1`,
    [matchId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    cycleId: row.current_cycle_id ?? '',
    cycleNumber: row.cycle_number ?? 1,
    oversPerInnings: row.overs_per_innings,
    currentState: row.current_state,
  };
}

export function createPredictionRepository(pool: PgPool): PredictionRepository {
  return {
    async createPrediction(
      userId: string,
      matchId: string,
      input: CreatePredictionRequest,
    ): Promise<PredictionRecord> {
      return withTransaction(pool, async (client) => {
        // Acquire the EXACT SAME row lock used by the simulator so prediction insertion
        // and the first-delivery transaction cannot race.
        const lockRes = await client.query<LockedMatchForPrediction>(
          `SELECT id, status, overs_per_innings, current_cycle_id, current_state
           FROM matches
           WHERE id = $1
           FOR UPDATE`,
          [matchId],
        );

        const match = lockRes.rows[0];
        if (!match) {
          throw new PredictionDomainError(404, `Match not found: ${matchId}`, 'MATCH_NOT_FOUND');
        }

        if (match.status !== 'live' || !match.current_cycle_id) {
          throw new PredictionDomainError(
            409,
            'This match is not currently accepting predictions',
            'MATCH_NOT_LIVE',
          );
        }

        if (input.over >= match.overs_per_innings) {
          throw new PredictionDomainError(
            400,
            `Over must be less than ${match.overs_per_innings}`,
            'OVER_OUT_OF_RANGE',
          );
        }

        const eligibility = computeEligibility(match.overs_per_innings, match.current_state);

        if (input.innings < eligibility.currentInningsNumber) {
          throw new PredictionDomainError(
            409,
            'This innings has already completed',
            'INNINGS_COMPLETED',
          );
        }

        if (input.innings === eligibility.currentInningsNumber) {
          if (input.over < eligibility.currentOverNumber) {
            throw new PredictionDomainError(
              409,
              'This over has already completed',
              'OVER_COMPLETED',
            );
          }
          if (
            input.over === eligibility.currentOverNumber &&
            eligibility.currentOverDeliveryEvents > 0
          ) {
            throw new PredictionDomainError(
              409,
              'Predictions are locked because this over has already started',
              'OVER_LOCKED',
            );
          }
          if (
            eligibility.eligibleOverNumber === null ||
            input.over !== eligibility.eligibleOverNumber
          ) {
            throw new PredictionDomainError(
              400,
              eligibility.eligibleOverNumber === null
                ? 'No more eligible overs remain in this innings'
                : `Predictions are only accepted for the next eligible over (${eligibility.eligibleOverNumber})`,
              'NOT_NEXT_ELIGIBLE_OVER',
            );
          }
        } else {
          // Only allow innings 2 over 0 when innings 1 is on its final over and already started.
          const canPredictNextInnings =
            input.innings === 2 &&
            input.over === 0 &&
            eligibility.currentInningsNumber === 1 &&
            eligibility.currentOverNumber === match.overs_per_innings - 1 &&
            eligibility.currentOverDeliveryEvents > 0;
          if (!canPredictNextInnings) {
            throw new PredictionDomainError(
              400,
              'Predictions are only accepted for the next eligible over',
              'INVALID_FUTURE_INNINGS',
            );
          }
        }

        try {
          const insertRes = await client.query<PredictionRow>(
            `INSERT INTO predictions (
               user_id, match_id, match_cycle_id, innings_number, over_number, bucket, status
             ) VALUES ($1, $2, $3, $4, $5, $6, 'pending')
             RETURNING *`,
            [userId, match.id, match.current_cycle_id, input.innings, input.over, input.bucket],
          );
          return mapPredictionRow(insertRes.rows[0]!);
        } catch (err) {
          if (isUniqueViolation(err)) {
            throw new PredictionDomainError(
              409,
              'You have already submitted a prediction for this over',
              'DUPLICATE_PREDICTION',
            );
          }
          throw err;
        }
      });
    },

    async getLeaderboard(matchId: string): Promise<LeaderboardResponse> {
      const info = await getActiveCycleInfo(pool, matchId);
      if (!info) {
        throw new PredictionDomainError(404, `Match not found: ${matchId}`, 'MATCH_NOT_FOUND');
      }

      const leaderboard = info.cycleId ? await queryLeaderboardForCycle(pool, info.cycleId) : [];
      return {
        matchId,
        cycleId: info.cycleId || null,
        cycleNumber: info.cycleNumber,
        leaderboard,
        updatedAt: new Date().toISOString(),
      };
    },

    async getMyPredictions(userId: string, matchId: string): Promise<MyPredictionsResponse> {
      const info = await getActiveCycleInfo(pool, matchId);
      if (!info) {
        throw new PredictionDomainError(404, `Match not found: ${matchId}`, 'MATCH_NOT_FOUND');
      }

      const eligibility = computeEligibility(info.oversPerInnings, info.currentState);
      const historyRes = await pool.query<PredictionRow>(
        `SELECT *
         FROM predictions
         WHERE user_id = $1 AND match_id = $2
         ORDER BY created_at DESC, innings_number DESC, over_number DESC
         LIMIT 50`,
        [userId, matchId],
      );

      const history = historyRes.rows.map(mapPredictionRow);
      const activePrediction =
        (info.cycleId &&
          history.find(
            (p) =>
              p.matchCycleId === info.cycleId &&
              p.inningsNumber === eligibility.currentInningsNumber &&
              (p.overNumber === eligibility.eligibleOverNumber ||
                p.overNumber === eligibility.currentOverNumber),
          )) ||
        null;

      // Community prediction distribution is ONLY exposed after an over is locked or settled.
      let lockedDistribution: PredictionDistribution | null = null;
      if (info.cycleId && eligibility.locked) {
        const distRes = await pool.query<{ bucket: PredictionBucket; cnt: string }>(
          `SELECT bucket, COUNT(*)::text AS cnt
           FROM predictions
           WHERE match_cycle_id = $1
             AND innings_number = $2
             AND over_number = $3
             AND status IN ('locked', 'settled')
           GROUP BY bucket`,
          [info.cycleId, eligibility.currentInningsNumber, eligibility.currentOverNumber],
        );
        const counts: Record<PredictionBucket, number> = { '0-5': 0, '6-10': 0, '11+': 0 };
        for (const row of distRes.rows) {
          counts[row.bucket] = Number(row.cnt);
        }
        lockedDistribution = buildPredictionDistribution(
          eligibility.currentInningsNumber,
          eligibility.currentOverNumber,
          counts,
        );
      }

      // Compute personal stats across all settled predictions for this match cycle.
      const statsChronologicalRes = await pool.query<{ awarded_points: number }>(
        `SELECT awarded_points
         FROM predictions
         WHERE user_id = $1
           AND match_cycle_id = $2
           AND status = 'settled'
         ORDER BY settled_at ASC, innings_number ASC, over_number ASC, id ASC`,
        [userId, info.cycleId || null],
      );

      const pointsList = statsChronologicalRes.rows.map((r) => r.awarded_points);
      const settledPredictions = pointsList.length;
      const totalPoints = pointsList.reduce((acc, p) => acc + p, 0);
      const exactPredictions = pointsList.filter((p) => p === 10).length;
      const adjacentPredictions = pointsList.filter((p) => p === 3).length;
      const accuracyPercentage =
        settledPredictions > 0
          ? Number(((exactPredictions * 100) / settledPredictions).toFixed(1))
          : 0;
      const { currentStreak, bestStreak } = calculatePredictionStreaks(pointsList);

      return {
        matchId,
        cycleId: info.cycleId || null,
        cycleNumber: info.cycleNumber,
        activeOver: {
          inningsNumber: eligibility.currentInningsNumber,
          overNumber: eligibility.currentOverNumber,
          locked: eligibility.locked,
          eligibleOverNumber: eligibility.eligibleOverNumber,
        },
        activePrediction,
        lockedDistribution,
        stats: {
          totalPredictions: history.filter((h) => h.matchCycleId === info.cycleId).length,
          settledPredictions,
          exactPredictions,
          adjacentPredictions,
          totalPoints,
          accuracyPercentage,
          currentStreak,
          bestStreak,
        },
        history,
      };
    },
  };
}
