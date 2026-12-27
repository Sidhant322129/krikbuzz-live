import {
  buildScorecardInnings,
  calculateRequiredRunRate,
  evaluateChaseOutcome,
  type BoundaryType,
  type ExtraType,
  type HistoricalSnapshotResponse,
  type PlayerRole,
  type ScorecardBallInput,
  type ScorecardPlayerRef,
  type ScorecardTeamInfo,
  type SecondaryExtraType,
  type WicketType,
} from '@krikbuzz/shared';
import type { PgPool } from '../db/pool.js';
import { buildFallbackCommentary } from '../services/ai/commentary.service.js';

export class SnapshotDomainError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'SnapshotDomainError';
  }
}

export interface SnapshotRepository {
  getSnapshotAtSeq(matchId: string, seq: number): Promise<HistoricalSnapshotResponse>;
}

interface MatchRow {
  id: string;
  title: string;
  overs_per_innings: number;
  last_seq: string;
  current_cycle_id: string | null;
  home_team_id: string;
  home_short_code: string;
  home_name: string;
  home_primary_color: string;
  away_team_id: string;
  away_short_code: string;
  away_name: string;
  away_primary_color: string;
}

interface AnchorRow {
  id: string;
  match_cycle_id: string;
  cycle_number: number;
  innings_id: string;
  innings_number: 1 | 2;
  batting_team_id: string;
  bowling_team_id: string;
  target_runs: number | null;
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
  commentary_text: string | null;
  commentary_source: 'none' | 'ai' | 'fallback' | null;
}

interface BallRow {
  seq: string;
  over_number: number;
  delivery_index: number;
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
  is_legal_delivery: boolean;
  completed_runs: number | null;
  batters_crossed: boolean | null;
  boundary_type: BoundaryType | null;
  next_batter_id: string | null;
}

interface PlayerRow {
  id: string;
  team_id: string;
  name: string;
  role: PlayerRole;
  jersey_number: number;
}

/**
 * Read-only historical snapshot repository keyed strictly by (matchId, seq).
 * Uses bounded indexed reads over existing tables and the pure deterministic
 * scorecard replayer for that exact match cycle & innings through `seq`.
 * Never mixes next cycle or later innings into a pinned moment.
 */
export function createSnapshotRepository(pool: PgPool): SnapshotRepository {
  const cache = new Map<string, HistoricalSnapshotResponse>();

  return {
    async getSnapshotAtSeq(matchId: string, seq: number): Promise<HistoricalSnapshotResponse> {
      if (!Number.isSafeInteger(seq) || seq <= 0) {
        throw new SnapshotDomainError(
          400,
          'INVALID_SEQ',
          'Query parameter "seq" must be a positive integer',
        );
      }

      const mRes = await pool.query<MatchRow>(
        `SELECT m.id, m.title, m.overs_per_innings, m.last_seq, m.current_cycle_id,
                ht.id AS home_team_id, ht.short_code AS home_short_code, ht.name AS home_name, ht.primary_color AS home_primary_color,
                at.id AS away_team_id, at.short_code AS away_short_code, at.name AS away_name, at.primary_color AS away_primary_color
         FROM matches m
         INNER JOIN teams ht ON ht.id = m.home_team_id
         INNER JOIN teams at ON at.id = m.away_team_id
         WHERE m.id = $1`,
        [matchId],
      );
      const match = mRes.rows[0];
      if (!match) {
        throw new SnapshotDomainError(404, 'MATCH_NOT_FOUND', `Match not found: ${matchId}`);
      }

      const liveLastSeq = Number(match.last_seq);
      if (seq > liveLastSeq) {
        throw new SnapshotDomainError(
          404,
          'FUTURE_SEQ',
          `Delivery #${seq} has not been bowled yet (latest committed sequence is #${liveLastSeq}).`,
        );
      }

      const cacheKey = `${matchId}:${seq}`;
      const cached = cache.get(cacheKey);
      if (cached) {
        return {
          ...cached,
          liveLastSeq,
          isCurrentCycle: cached.cycleId === match.current_cycle_id,
        };
      }

      const anchorRes = await pool.query<AnchorRow>(
        `SELECT b.id, b.match_cycle_id, mc.cycle_number, b.innings_id, i.innings_number,
                i.batting_team_id, i.bowling_team_id, i.target_runs,
                b.seq, b.over_number, b.delivery_index, b.legal_ball_count,
                b.striker_id, b.non_striker_id, b.bowler_id,
                b.batter_runs, b.extra_runs, b.extra_type,
                b.secondary_extra_type, b.secondary_extra_runs,
                b.total_runs, b.is_wicket, b.wicket_type, b.dismissed_player_id,
                b.boundary_type, b.free_hit_delivery, b.is_legal_delivery, b.bowled_at,
                bc.commentary_text, bc.source AS commentary_source
         FROM balls b
         INNER JOIN match_cycles mc ON mc.id = b.match_cycle_id
         INNER JOIN innings i ON i.id = b.innings_id
         LEFT JOIN ball_commentary bc ON bc.ball_id = b.id
         WHERE b.match_id = $1 AND b.seq = $2`,
        [matchId, seq],
      );
      const anchor = anchorRes.rows[0];
      if (!anchor) {
        throw new SnapshotDomainError(
          404,
          'SEQ_NOT_FOUND',
          `Delivery #${seq} is unavailable in match history.`,
        );
      }

      const [playersRes, cycleBallsRes] = await Promise.all([
        pool.query<PlayerRow>(
          `SELECT id, team_id, name, role, jersey_number
           FROM players
           WHERE team_id IN ($1, $2)
           ORDER BY jersey_number ASC, name ASC`,
          [match.home_team_id, match.away_team_id],
        ),
        // Strictly scoped to this ball's exact cycle AND innings through `seq`.
        pool.query<BallRow>(
          `SELECT seq, over_number, delivery_index, striker_id, non_striker_id, bowler_id,
                  batter_runs, extra_runs, extra_type, secondary_extra_type, secondary_extra_runs,
                  total_runs, is_wicket, wicket_type, dismissed_player_id, is_legal_delivery,
                  completed_runs, batters_crossed, boundary_type, next_batter_id
           FROM balls
           WHERE match_cycle_id = $1
             AND innings_id = $2
             AND seq <= $3
           ORDER BY seq ASC`,
          [anchor.match_cycle_id, anchor.innings_id, seq],
        ),
      ]);

      const homeTeam: ScorecardTeamInfo = {
        id: match.home_team_id,
        shortCode: match.home_short_code,
        name: match.home_name,
        primaryColor: match.home_primary_color,
      };
      const awayTeam: ScorecardTeamInfo = {
        id: match.away_team_id,
        shortCode: match.away_short_code,
        name: match.away_name,
        primaryColor: match.away_primary_color,
      };
      const teamById = new Map([
        [homeTeam.id, homeTeam],
        [awayTeam.id, awayTeam],
      ]);

      const squadByTeam = new Map<string, ScorecardPlayerRef[]>();
      const nameById = new Map<string, string>();
      for (const p of playersRes.rows) {
        nameById.set(p.id, p.name);
        const list = squadByTeam.get(p.team_id) ?? [];
        list.push({ playerId: p.id, name: p.name, role: p.role, jerseyNumber: p.jersey_number });
        squadByTeam.set(p.team_id, list);
      }

      const ballInputs: ScorecardBallInput[] = cycleBallsRes.rows.map((b) => ({
        seq: Number(b.seq),
        overNumber: b.over_number,
        deliveryIndex: b.delivery_index,
        strikerId: b.striker_id,
        nonStrikerId: b.non_striker_id,
        bowlerId: b.bowler_id,
        batterRuns: b.batter_runs,
        extraRuns: b.extra_runs,
        extraType: b.extra_type,
        secondaryExtraType: b.secondary_extra_type ?? 'none',
        secondaryExtraRuns: b.secondary_extra_runs ?? 0,
        totalRuns: b.total_runs,
        isWicket: b.is_wicket,
        wicketType: b.wicket_type,
        dismissedPlayerId: b.dismissed_player_id,
        isLegalDelivery: b.is_legal_delivery,
        completedRuns: b.completed_runs,
        battersCrossed: Boolean(b.batters_crossed),
        boundaryType: b.boundary_type ?? 'none',
        nextBatterId: b.next_batter_id,
      }));

      const battingTeam = teamById.get(anchor.batting_team_id) ?? homeTeam;
      const bowlingTeam = teamById.get(anchor.bowling_team_id) ?? awayTeam;
      const battingSquad = squadByTeam.get(anchor.batting_team_id) ?? [];
      const bowlingSquad = squadByTeam.get(anchor.bowling_team_id) ?? [];
      const maxWickets =
        battingSquad.length >= 2 && bowlingSquad.length >= 2
          ? Math.min(10, battingSquad.length - 1, bowlingSquad.length - 1)
          : battingSquad.length >= 2
            ? Math.min(10, battingSquad.length - 1)
            : 10;

      // Determine historical completion strictly from deliveries committed through `seq`
      // — never from live match status or future deliveries.
      const totalRunsThroughSeq = ballInputs.reduce((sum, b) => sum + b.totalRuns, 0);
      const wicketsThroughSeq = ballInputs.filter((b) => b.isWicket).length;
      const legalBallsThroughSeq = ballInputs.filter((b) => b.isLegalDelivery).length;
      const maxLegalBalls = match.overs_per_innings * 6;
      const histInningsCompleted =
        wicketsThroughSeq >= maxWickets ||
        legalBallsThroughSeq >= maxLegalBalls ||
        (anchor.target_runs !== null && totalRunsThroughSeq >= anchor.target_runs);

      const innings = buildScorecardInnings({
        inningsNumber: anchor.innings_number,
        status: histInningsCompleted ? 'completed' : 'live',
        battingTeam,
        bowlingTeam,
        battingSquad,
        bowlingSquad,
        persistedTotalRuns: 0,
        persistedWickets: 0,
        persistedLegalBalls: 0,
        targetRuns: anchor.target_runs,
        balls: ballInputs,
        ballsPerOver: 6,
        maxWickets,
      });

      const chaseOutcome = evaluateChaseOutcome({
        targetRuns: anchor.target_runs,
        currentRuns: innings.totalRuns,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        oversPerInnings: match.overs_per_innings,
        maxWickets,
        inningsCompleted: histInningsCompleted,
      });
      const requiredRunRate =
        chaseOutcome.status === 'ongoing' && anchor.target_runs !== null
          ? calculateRequiredRunRate(
              anchor.target_runs,
              innings.totalRuns,
              chaseOutcome.remainingBalls,
            )
          : null;

      const strikerName = nameById.get(anchor.striker_id) ?? 'Batter';
      const nonStrikerName = nameById.get(anchor.non_striker_id) ?? 'Batter';
      const bowlerName = nameById.get(anchor.bowler_id) ?? 'Bowler';
      const dismissedPlayerName = anchor.dismissed_player_id
        ? (nameById.get(anchor.dismissed_player_id) ?? 'Batter')
        : null;

      const hasPersistedCommentary = Boolean(
        anchor.commentary_text && anchor.commentary_source && anchor.commentary_source !== 'none',
      );
      const commentarySource =
        hasPersistedCommentary && anchor.commentary_source === 'ai' ? 'ai' : 'fallback';
      const commentaryText = hasPersistedCommentary
        ? anchor.commentary_text!
        : buildFallbackCommentary({
            matchId: match.id,
            cycleId: anchor.match_cycle_id,
            seq,
            inningsNumber: anchor.innings_number,
            overNumber: anchor.over_number,
            legalBallCount: anchor.legal_ball_count,
            batterName: strikerName,
            bowlerName,
            dismissedPlayerName,
            batterRuns: anchor.batter_runs,
            extraRuns: anchor.extra_runs,
            extraType: anchor.extra_type,
            secondaryExtraType: anchor.secondary_extra_type ?? 'none',
            secondaryExtraRuns: anchor.secondary_extra_runs ?? 0,
            totalRuns: anchor.total_runs,
            isWicket: anchor.is_wicket,
            wicketType: anchor.wicket_type,
            boundaryType: anchor.boundary_type ?? 'none',
            freeHitDelivery: Boolean(anchor.free_hit_delivery),
          });

      const battingRows = innings.batting.filter((b) => b.status === 'batting');
      battingRows.sort((a, b) => {
        if (innings.strikerId && a.playerId === innings.strikerId) return -1;
        if (innings.strikerId && b.playerId === innings.strikerId) return 1;
        if (innings.nonStrikerId && a.playerId === innings.nonStrikerId) return -1;
        if (innings.nonStrikerId && b.playerId === innings.nonStrikerId) return 1;
        return 0;
      });
      const battersAtCrease = histInningsCompleted
        ? []
        : battingRows.slice(0, 2).map((b) => ({
            playerId: b.playerId,
            name: b.name,
            runs: b.runs,
            ballsFaced: b.ballsFaced,
            fours: b.fours,
            sixes: b.sixes,
            strikeRate: b.strikeRate,
          }));

      // Respect reconstructed post-delivery currentBowlerId (null between overs or when completed).
      // The actual bowler of `seq` remains preserved on `snapshot.delivery.bowlerName`.
      const activeBowlerRow =
        !histInningsCompleted && innings.currentBowlerId
          ? (innings.bowling.find((b) => b.playerId === innings.currentBowlerId) ?? null)
          : null;

      const currentPartnership = histInningsCompleted
        ? null
        : (innings.partnerships.find((p) => p.isCurrent) ?? null);

      const snapshot: HistoricalSnapshotResponse = {
        matchId: match.id,
        title: match.title,
        seq,
        liveLastSeq,
        cycleId: anchor.match_cycle_id,
        cycleNumber: anchor.cycle_number,
        isCurrentCycle: anchor.match_cycle_id === match.current_cycle_id,
        inningsNumber: anchor.innings_number,
        battingTeamCode: battingTeam.shortCode,
        bowlingTeamCode: bowlingTeam.shortCode,
        totalRuns: innings.totalRuns,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        overs: innings.overs,
        runRate: innings.runRate,
        targetRuns: anchor.target_runs,
        requiredRunRate,
        battersAtCrease,
        currentBowler: activeBowlerRow
          ? {
              playerId: activeBowlerRow.playerId,
              name: activeBowlerRow.name,
              overs: activeBowlerRow.overs,
              runsConceded: activeBowlerRow.runsConceded,
              wickets: activeBowlerRow.wickets,
              economy: activeBowlerRow.economy,
            }
          : null,
        partnership: currentPartnership
          ? {
              runs: currentPartnership.runs,
              balls: currentPartnership.balls,
              batter1Name: currentPartnership.batter1Name,
              batter2Name: currentPartnership.batter2Name,
            }
          : null,
        delivery: {
          seq,
          cycleId: anchor.match_cycle_id,
          cycleNumber: anchor.cycle_number,
          inningsNumber: anchor.innings_number,
          overNumber: anchor.over_number,
          deliveryIndex: anchor.delivery_index,
          legalBallCount: anchor.legal_ball_count,
          strikerName,
          nonStrikerName,
          bowlerName,
          dismissedPlayerName,
          batterRuns: anchor.batter_runs,
          extraRuns: anchor.extra_runs,
          extraType: anchor.extra_type,
          secondaryExtraType: anchor.secondary_extra_type ?? 'none',
          secondaryExtraRuns: anchor.secondary_extra_runs ?? 0,
          totalRuns: anchor.total_runs,
          isLegalDelivery: anchor.is_legal_delivery,
          isWicket: anchor.is_wicket,
          wicketType: anchor.wicket_type,
          boundaryType: anchor.boundary_type ?? 'none',
          freeHitDelivery: Boolean(anchor.free_hit_delivery),
          bowledAt:
            anchor.bowled_at instanceof Date
              ? anchor.bowled_at.toISOString()
              : String(anchor.bowled_at),
          commentaryText,
          commentarySource,
        },
      };

      // Immutable historical snapshot cache (bounded to 150 moments).
      if (cache.size >= 150) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(cacheKey, snapshot);
      return snapshot;
    },
  };
}
