import {
  applyDelivery,
  createMatchState,
  isLegalExtra,
  replayDeliveries,
  type BoundaryType,
  type BallWsMessage,
  type DeliveryEventInput,
  type ExtraType,
  type LeaderboardUpdatedWsMessage,
  type MatchState,
  type OverSettledWsMessage,
  type PredictionLockedWsMessage,
  type SecondaryExtraType,
  type WicketType,
} from '@krikbuzz/shared';
import type { PgPool, PgPoolClient } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import {
  lockOverPredictionsInTx,
  queryLeaderboardForCycle,
  settleOverPredictionsInTx,
} from '../repositories/prediction.repository.js';
import { generateSimulatedDelivery } from './delivery-generator.js';
import type { SimulatorTickResult } from './simulator.service.js';

interface LockedMatchRow {
  id: string;
  home_team_id: string;
  away_team_id: string;
  overs_per_innings: number;
  last_seq: string;
  current_cycle_id: string | null;
  current_state: MatchState | null;
  is_due: boolean;
  retry_after_ms: number;
}

interface CycleRow {
  id: string;
  cycle_number: number;
}

interface InningsRow {
  id: string;
  innings_number: number;
}

interface ReplayBallRow {
  seq: string;
  striker_id: string;
  non_striker_id: string;
  bowler_id: string;
  batter_runs: number;
  extra_runs: number;
  extra_type: ExtraType;
  secondary_extra_type: SecondaryExtraType;
  secondary_extra_runs: number;
  completed_runs: number | null;
  boundary_type: BoundaryType;
  is_wicket: boolean;
  wicket_type: WicketType | null;
  dismissed_player_id: string | null;
  batters_crossed: boolean;
  next_batter_id: string | null;
}

async function recoverCycleStateFromBalls(
  client: PgPoolClient,
  match: LockedMatchRow,
  cycleId: string,
  rosterCache: Map<string, string[]>,
): Promise<MatchState> {
  const fresh = await createFreshMatchStateFromDb(client, match, rosterCache);
  const res = await client.query<ReplayBallRow>(
    `SELECT
       seq, striker_id, non_striker_id, bowler_id,
       batter_runs, extra_runs, extra_type,
       secondary_extra_type, secondary_extra_runs,
       completed_runs, boundary_type, is_wicket,
       wicket_type, dismissed_player_id, batters_crossed, next_batter_id
     FROM balls
     WHERE match_cycle_id = $1
     ORDER BY seq ASC`,
    [cycleId],
  );

  if (res.rows.length === 0) {
    return fresh;
  }

  const deliveries: DeliveryEventInput[] = res.rows.map((r) => ({
    seq: Number(r.seq),
    strikerId: r.striker_id,
    nonStrikerId: r.non_striker_id,
    bowlerId: r.bowler_id,
    batterRuns: r.batter_runs,
    extraType: r.extra_type,
    extraRuns: r.extra_runs,
    secondaryExtraType: r.secondary_extra_type,
    secondaryExtraRuns: r.secondary_extra_runs,
    ...(r.completed_runs !== null ? { completedRuns: r.completed_runs } : {}),
    boundary: r.boundary_type,
    ...(r.is_wicket
      ? {
          isWicket: true,
          wicketType: r.wicket_type ?? undefined,
          dismissedPlayerId: r.dismissed_player_id ?? undefined,
          battersCrossed: r.batters_crossed,
          ...(r.next_batter_id ? { nextBatterId: r.next_batter_id } : {}),
        }
      : {}),
  }));

  return replayDeliveries(fresh, deliveries, { requireContiguousSeq: true }).state;
}

function isValidSnapshot(
  snapshot: unknown,
  matchId: string,
  expectedLastSeq: number,
): snapshot is MatchState {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const s = snapshot as Partial<MatchState>;
  if (!s.config || s.config.matchId !== matchId) return false;
  if (!s.currentInnings || typeof s.currentInnings.totalRuns !== 'number') return false;
  if (
    typeof s.currentInnings.strikerId !== 'string' ||
    typeof s.currentInnings.nonStrikerId !== 'string'
  ) {
    return false;
  }
  // Reject missing/null snapshot sequence when committed deliveries already exist.
  if (expectedLastSeq > 0 && s.lastSeq !== expectedLastSeq) return false;
  if (s.lastSeq !== null && s.lastSeq !== undefined && s.lastSeq !== expectedLastSeq) return false;
  return true;
}

async function loadRosterIds(
  client: PgPoolClient,
  teamId: string,
  cache: Map<string, string[]>,
): Promise<string[]> {
  const cached = cache.get(teamId);
  if (cached) return cached;
  const res = await client.query<{ id: string }>(
    'SELECT id FROM players WHERE team_id = $1 ORDER BY jersey_number ASC',
    [teamId],
  );
  const ids = res.rows.map((r) => r.id);
  cache.set(teamId, ids);
  return ids;
}

async function createFreshMatchStateFromDb(
  client: PgPoolClient,
  match: LockedMatchRow,
  rosterCache: Map<string, string[]>,
): Promise<MatchState> {
  const homePlayerIds = await loadRosterIds(client, match.home_team_id, rosterCache);
  const awayPlayerIds = await loadRosterIds(client, match.away_team_id, rosterCache);
  return createMatchState({
    matchId: match.id,
    homeTeamId: match.home_team_id,
    awayTeamId: match.away_team_id,
    homePlayerIds,
    awayPlayerIds,
    oversPerInnings: match.overs_per_innings,
  });
}

export interface CommittedBallNotification extends SimulatorTickResult {
  applied: true;
  matchId: string;
  seq: number;
  wsMessage: BallWsMessage;
  predictionLocked?: PredictionLockedWsMessage;
  overSettled?: OverSettledWsMessage;
  leaderboardUpdated?: LeaderboardUpdatedWsMessage;
}

/**
 * Creates a transactional, DB-locked simulation tick runner.
 * Acquires SELECT ... FOR UPDATE on the match row and checks DB clock (NOW() >= next_delivery_at)
 * so multiple backend instances can never double the delivery speed or emit duplicate seq numbers.
 */
export function createDemoSimulatorRunner(pool: PgPool) {
  // Immutable team rosters and active cycle/innings IDs cached in memory to avoid
  // redundant remote DB round-trips inside the SELECT ... FOR UPDATE transaction.
  const MAX_CACHE_ENTRIES = 64;
  const rosterCache = new Map<string, string[]>();
  const cycleCache = new Map<string, number>();
  const inningsCache = new Map<string, string>();
  const setBounded = <V>(map: Map<string, V>, key: string, value: V) => {
    if (map.size >= MAX_CACHE_ENTRIES && !map.has(key)) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, value);
  };

  return async function runTick(
    matchId: string,
    opts: { force: boolean; nextIntervalMs: number },
  ): Promise<SimulatorTickResult> {
    return withTransaction(pool, async (client) => {
      const lockRes = await client.query<LockedMatchRow>(
        `SELECT
           id,
           home_team_id,
           away_team_id,
           overs_per_innings,
           last_seq,
           current_cycle_id,
           current_state,
           (NOW() >= next_delivery_at) AS is_due,
           GREATEST(0, EXTRACT(EPOCH FROM (next_delivery_at - NOW())) * 1000)::int AS retry_after_ms
         FROM matches
         WHERE id = $1
         FOR UPDATE`,
        [matchId],
      );

      const match = lockRes.rows[0];
      if (!match) {
        return { applied: false, reason: 'match_not_found' };
      }

      if (!opts.force && !match.is_due) {
        return {
          applied: false,
          reason: 'not_due',
          retryAfterMs: Math.max(15, match.retry_after_ms),
        };
      }

      const prevSeq = Number(match.last_seq);
      if (!Number.isSafeInteger(prevSeq) || prevSeq < 0) {
        throw new Error('Match last_seq exceeds safe integer bounds');
      }
      const nextSeq = prevSeq + 1;

      // Ensure active cycle exists (cached by cycleId)
      let cycleId = match.current_cycle_id;
      let cycleNumber = 1;
      if (cycleId) {
        const cachedCycleNum = cycleCache.get(cycleId);
        if (cachedCycleNum !== undefined) {
          cycleNumber = cachedCycleNum;
        } else {
          const cRes = await client.query<CycleRow>(
            'SELECT id, cycle_number FROM match_cycles WHERE id = $1',
            [cycleId],
          );
          if (cRes.rows[0]) {
            cycleNumber = cRes.rows[0].cycle_number;
            setBounded(cycleCache, cycleId, cycleNumber);
          } else {
            cycleId = null;
          }
        }
      }
      if (!cycleId) {
        const cIns = await client.query<CycleRow>(
          `INSERT INTO match_cycles (match_id, cycle_number, status)
           VALUES ($1, 1, 'live')
           RETURNING id, cycle_number`,
          [match.id],
        );
        cycleId = cIns.rows[0]!.id;
        cycleNumber = cIns.rows[0]!.cycle_number;
        setBounded(cycleCache, cycleId, cycleNumber);
      }

      // Restore validated snapshot, or deterministically replay the current cycle if snapshot is missing/invalid
      const stateBefore: MatchState = isValidSnapshot(match.current_state, match.id, prevSeq)
        ? match.current_state
        : await recoverCycleStateFromBalls(client, match, cycleId, rosterCache);

      const delivery = generateSimulatedDelivery(stateBefore);
      const { state: stateAfter, events } = applyDelivery(stateBefore, {
        ...delivery,
        seq: nextSeq,
      });

      const inningsBefore = stateBefore.currentInnings;
      const inningsCacheKey = `${cycleId}:${inningsBefore.inningsNumber}`;
      let activeInningsId = inningsCache.get(inningsCacheKey);
      if (!activeInningsId) {
        const inningsRowRes = await client.query<InningsRow>(
          `SELECT id, innings_number
           FROM innings
           WHERE match_cycle_id = $1 AND innings_number = $2`,
          [cycleId, inningsBefore.inningsNumber],
        );
        activeInningsId = inningsRowRes.rows[0]?.id;
        if (!activeInningsId) {
          const insInn = await client.query<InningsRow>(
            `INSERT INTO innings (match_cycle_id, innings_number, batting_team_id, bowling_team_id, status)
             VALUES ($1, $2, $3, $4, 'live')
             RETURNING id, innings_number`,
            [
              cycleId,
              inningsBefore.inningsNumber,
              inningsBefore.battingTeamId,
              inningsBefore.bowlingTeamId,
            ],
          );
          activeInningsId = insInn.rows[0]!.id;
        }
        setBounded(inningsCache, inningsCacheKey, activeInningsId);
      }

      const isLegal = isLegalExtra(delivery.extraType);
      const totalRunsOnBall = delivery.batterRuns + delivery.extraRuns;
      const overNumber = inningsBefore.currentOver.overNumber;
      const deliveryIndex = inningsBefore.currentOver.deliveryEvents + 1;
      const legalBallCount = inningsBefore.currentOver.legalBalls + (isLegal ? 1 : 0);

      // Determine updated innings stats for the innings that was just bowled
      const inningsJustBowled =
        events.some((e) => e.type === 'INNINGS_COMPLETED') && inningsBefore.inningsNumber === 1
          ? stateAfter.firstInnings!
          : stateAfter.currentInnings;

      const overCompletedEvent = events.find((e) => e.type === 'OVER_COMPLETED');
      const overStartedEvent = events.find((e) => e.type === 'OVER_STARTED');
      const inningsCompletedEvent = events.find((e) => e.type === 'INNINGS_COMPLETED');
      const shouldSettleOver =
        Boolean(overCompletedEvent) ||
        (Boolean(inningsCompletedEvent) && inningsBefore.currentOver.deliveryEvents >= 0);

      let predictionLockedMsg: PredictionLockedWsMessage | undefined;
      let overSettledMsg: OverSettledWsMessage | undefined;
      let leaderboardUpdatedMsg: LeaderboardUpdatedWsMessage | undefined;
      let nextCycleId = cycleId;
      let persistedState: MatchState = stateAfter;
      const intervalSec = Math.max(0.25, opts.nextIntervalMs / 1000);

      const isFastPathTick =
        !overStartedEvent &&
        !shouldSettleOver &&
        !inningsCompletedEvent &&
        stateAfter.phase !== 'completed';

      if (isFastPathTick) {
        // Fast path (~75-80% of deliveries): persist ball + pending commentary + innings + match
        // in ONE atomic PostgreSQL CTE statement, cutting 2 full remote DB round-trips per ball
        // while preserving identical transaction atomicity, locking, and wake-from-sleep anti-burst.
        await client.query(
          `WITH inserted_ball AS (
             INSERT INTO balls (
               match_id, match_cycle_id, innings_id, seq, over_number, delivery_index,
               legal_ball_count, striker_id, non_striker_id, bowler_id,
               batter_runs, extra_runs, extra_type, total_runs,
               is_wicket, wicket_type, dismissed_player_id, is_legal_delivery,
               secondary_extra_type, secondary_extra_runs, completed_runs,
               boundary_type, batters_crossed, free_hit_delivery, next_batter_id
             ) VALUES (
               $1, $2, $3, $4, $5, $6,
               $7, $8, $9, $10,
               $11, $12, $13, $14,
               $15, $16, $17, $18,
               $19, $20, $21,
               $22, $23, $24, $25
             )
             RETURNING id
           ),
           inserted_commentary AS (
             INSERT INTO ball_commentary (ball_id, status, source)
             SELECT id, 'pending', 'none' FROM inserted_ball
             ON CONFLICT (ball_id) DO NOTHING
           ),
           updated_innings AS (
             UPDATE innings
             SET total_runs = $26,
                 wickets = $27,
                 legal_balls = $28,
                 status = $29,
                 updated_at = NOW()
             WHERE id = $3
           )
           UPDATE matches
           SET last_seq = $4,
               current_cycle_id = $2,
               current_state = $30::jsonb,
               next_delivery_at = CASE
                 WHEN $31 THEN NOW() + make_interval(secs => $32)
                 WHEN next_delivery_at < NOW() - make_interval(secs => $32)
                   THEN NOW() + make_interval(secs => $32)
                 ELSE GREATEST(
                   NOW() + INTERVAL '50 milliseconds',
                   next_delivery_at + make_interval(secs => $32)
                 )
               END,
               updated_at = NOW()
           WHERE id = $1`,
          [
            match.id,
            cycleId,
            activeInningsId,
            nextSeq,
            overNumber,
            deliveryIndex,
            legalBallCount,
            delivery.strikerId,
            delivery.nonStrikerId,
            delivery.bowlerId,
            delivery.batterRuns,
            delivery.extraRuns,
            delivery.extraType,
            totalRunsOnBall,
            Boolean(delivery.isWicket),
            delivery.wicketType ?? null,
            delivery.dismissedPlayerId ?? null,
            isLegal,
            delivery.secondaryExtraType ?? 'none',
            delivery.secondaryExtraRuns ?? 0,
            delivery.completedRuns ?? null,
            delivery.boundary ?? 'none',
            Boolean(delivery.battersCrossed),
            inningsBefore.freeHitActive,
            delivery.nextBatterId ?? null,
            inningsJustBowled.totalRuns,
            inningsJustBowled.wickets,
            inningsJustBowled.legalBalls,
            inningsJustBowled.completed ? 'completed' : 'live',
            JSON.stringify(persistedState),
            opts.force,
            intervalSec,
          ],
        );
      } else {
        // Persist complete lossless delivery row + atomic pending commentary job in ONE round-trip CTE
        // inside the SELECT ... FOR UPDATE transaction.
        await client.query(
          `WITH inserted_ball AS (
             INSERT INTO balls (
               match_id, match_cycle_id, innings_id, seq, over_number, delivery_index,
               legal_ball_count, striker_id, non_striker_id, bowler_id,
               batter_runs, extra_runs, extra_type, total_runs,
               is_wicket, wicket_type, dismissed_player_id, is_legal_delivery,
               secondary_extra_type, secondary_extra_runs, completed_runs,
               boundary_type, batters_crossed, free_hit_delivery, next_batter_id
             ) VALUES (
               $1, $2, $3, $4, $5, $6,
               $7, $8, $9, $10,
               $11, $12, $13, $14,
               $15, $16, $17, $18,
               $19, $20, $21,
               $22, $23, $24, $25
             )
             RETURNING id
           )
           INSERT INTO ball_commentary (ball_id, status, source)
           SELECT id, 'pending', 'none' FROM inserted_ball
           ON CONFLICT (ball_id) DO NOTHING`,
          [
            match.id,
            cycleId,
            activeInningsId,
            nextSeq,
            overNumber,
            deliveryIndex,
            legalBallCount,
            delivery.strikerId,
            delivery.nonStrikerId,
            delivery.bowlerId,
            delivery.batterRuns,
            delivery.extraRuns,
            delivery.extraType,
            totalRunsOnBall,
            Boolean(delivery.isWicket),
            delivery.wicketType ?? null,
            delivery.dismissedPlayerId ?? null,
            isLegal,
            delivery.secondaryExtraType ?? 'none',
            delivery.secondaryExtraRuns ?? 0,
            delivery.completedRuns ?? null,
            delivery.boundary ?? 'none',
            Boolean(delivery.battersCrossed),
            inningsBefore.freeHitActive,
            delivery.nextBatterId ?? null,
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
            inningsJustBowled.totalRuns,
            inningsJustBowled.wickets,
            inningsJustBowled.legalBalls,
            inningsJustBowled.completed ? 'completed' : 'live',
            activeInningsId,
          ],
        );

        if (overStartedEvent) {
          const lockedResult = await lockOverPredictionsInTx(client, {
            cycleId,
            inningsNumber: overStartedEvent.inningsNumber,
            overNumber: overStartedEvent.overNumber,
          });
          predictionLockedMsg = {
            type: 'prediction_locked',
            matchId: match.id,
            cycleId,
            inningsNumber: overStartedEvent.inningsNumber,
            overNumber: overStartedEvent.overNumber,
            lockedCount: lockedResult.lockedCount,
            distribution: lockedResult.distribution,
            lockedAt: new Date().toISOString(),
          };
        }

        // Settle completed over OR mid-over innings termination (early chase / all-out).
        // Scoped strictly to the ORIGINAL cycleId BEFORE any demo cycle rollover!
        if (shouldSettleOver) {
          const settleRuns = overCompletedEvent
            ? overCompletedEvent.overRuns
            : inningsJustBowled.currentOver.runs;
          const settleInningsNumber = overCompletedEvent
            ? overCompletedEvent.inningsNumber
            : inningsJustBowled.inningsNumber;
          const settleOverNumber = overCompletedEvent ? overCompletedEvent.overNumber : overNumber;

          const settled = await settleOverPredictionsInTx(client, {
            cycleId,
            inningsNumber: settleInningsNumber,
            overNumber: settleOverNumber,
            actualRuns: settleRuns,
          });

          overSettledMsg = {
            type: 'over_settled',
            matchId: match.id,
            cycleId,
            inningsNumber: settleInningsNumber,
            overNumber: settleOverNumber,
            actualRuns: settleRuns,
            actualBucket: settled.actualBucket,
            settledCount: settled.settledCount,
            exactCount: settled.exactCount,
            adjacentCount: settled.adjacentCount,
            isPartialOver: !overCompletedEvent,
            settledAt: new Date().toISOString(),
          };

          if (settled.settledCount > 0) {
            const leaderboard = await queryLeaderboardForCycle(client, cycleId);
            leaderboardUpdatedMsg = {
              type: 'leaderboard_updated',
              matchId: match.id,
              cycleId,
              cycleNumber,
              leaderboard,
              updatedAt: new Date().toISOString(),
            };
          }
        }

        // If innings 1 completed, create innings 2 row immediately
        if (
          inningsCompletedEvent &&
          inningsBefore.inningsNumber === 1 &&
          stateAfter.phase !== 'completed'
        ) {
          const inn2 = stateAfter.currentInnings;
          await client.query(
            `INSERT INTO innings (match_cycle_id, innings_number, batting_team_id, bowling_team_id, target_runs, status)
             VALUES ($1, 2, $2, $3, $4, 'live')
             ON CONFLICT (match_cycle_id, innings_number) DO NOTHING`,
            [cycleId, inn2.battingTeamId, inn2.bowlingTeamId, inn2.targetRuns],
          );
        }

        // If match completed, archive result on current cycle & roll over to next cycle WITHOUT resetting last_seq
        if (stateAfter.phase === 'completed' && stateAfter.result) {
          await client.query(
            `UPDATE match_cycles
             SET status = 'completed',
                 winner_team_id = $1,
                 result_type = $2,
                 result_margin = $3,
                 result_summary = $4,
                 completed_at = NOW()
             WHERE id = $5`,
            [
              stateAfter.result.winnerTeamId,
              stateAfter.result.type,
              stateAfter.result.margin,
              stateAfter.result.summary,
              cycleId,
            ],
          );

          const nextCycleRes = await client.query<CycleRow>(
            `INSERT INTO match_cycles (match_id, cycle_number, status)
             VALUES (
               $1,
               (SELECT COALESCE(MAX(cycle_number), 0) + 1 FROM match_cycles WHERE match_id = $1),
               'live'
             )
             RETURNING id, cycle_number`,
            [match.id],
          );
          nextCycleId = nextCycleRes.rows[0]!.id;
          setBounded(cycleCache, nextCycleId, nextCycleRes.rows[0]!.cycle_number);

          const freshState = await createFreshMatchStateFromDb(client, match, rosterCache);
          persistedState = { ...freshState, lastSeq: nextSeq };

          await client.query(
            `INSERT INTO innings (match_cycle_id, innings_number, batting_team_id, bowling_team_id, status)
             VALUES ($1, 1, $2, $3, 'live')`,
            [
              nextCycleId,
              freshState.currentInnings.battingTeamId,
              freshState.currentInnings.bowlingTeamId,
            ],
          );
        }

        await client.query(
          `UPDATE matches
           SET last_seq = $1,
               current_cycle_id = $2,
               current_state = $3::jsonb,
               next_delivery_at = CASE
                 WHEN $6 THEN NOW() + make_interval(secs => $4)
                 WHEN next_delivery_at < NOW() - make_interval(secs => $4)
                   THEN NOW() + make_interval(secs => $4)
                 ELSE GREATEST(
                   NOW() + INTERVAL '50 milliseconds',
                   next_delivery_at + make_interval(secs => $4)
                 )
               END,
               updated_at = NOW()
           WHERE id = $5`,
          [nextSeq, nextCycleId, JSON.stringify(persistedState), intervalSec, match.id, opts.force],
        );
      }

      const notification: CommittedBallNotification = {
        applied: true,
        matchId: match.id,
        seq: nextSeq,
        wsMessage: {
          type: 'ball',
          matchId: match.id,
          seq: nextSeq,
          cycleId,
          inningsNumber: inningsJustBowled.inningsNumber,
          overNumber,
          deliveryIndex,
          legalBallCount,
          strikerId: delivery.strikerId,
          nonStrikerId: delivery.nonStrikerId,
          bowlerId: delivery.bowlerId,
          batterRuns: delivery.batterRuns,
          extraRuns: delivery.extraRuns,
          extraType: delivery.extraType,
          secondaryExtraType: delivery.secondaryExtraType ?? 'none',
          secondaryExtraRuns: delivery.secondaryExtraRuns ?? 0,
          totalRuns: totalRunsOnBall,
          isLegalDelivery: isLegal,
          isWicket: Boolean(delivery.isWicket),
          wicketType: delivery.wicketType ?? null,
          dismissedPlayerId: delivery.dismissedPlayerId ?? null,
          boundaryType: delivery.boundary ?? 'none',
          freeHitDelivery: inningsBefore.freeHitActive,
          bowledAt: new Date().toISOString(),
          replayed: false,
          score: {
            inningsNumber: inningsJustBowled.inningsNumber,
            totalRuns: inningsJustBowled.totalRuns,
            wickets: inningsJustBowled.wickets,
            legalBalls: inningsJustBowled.legalBalls,
            overs: `${Math.floor(inningsJustBowled.legalBalls / 6)}.${inningsJustBowled.legalBalls % 6}`,
            runRate:
              inningsJustBowled.legalBalls > 0
                ? Number(
                    ((inningsJustBowled.totalRuns * 6) / inningsJustBowled.legalBalls).toFixed(2),
                  )
                : 0,
          },
        },
        ...(predictionLockedMsg ? { predictionLocked: predictionLockedMsg } : {}),
        ...(overSettledMsg ? { overSettled: overSettledMsg } : {}),
        ...(leaderboardUpdatedMsg ? { leaderboardUpdated: leaderboardUpdatedMsg } : {}),
      };
      return notification;
    });
  };
}
