import {
  buildScorecardInnings,
  calculateRequiredRunRate,
  computeScorecardResult,
  computeTurningPoints,
  type BoundaryType,
  type ExtraType,
  type PlayerRole,
  type ScorecardBallInput,
  type ScorecardInnings,
  type ScorecardMatchResult,
  type ScorecardPlayerRef,
  type ScorecardTeamInfo,
  type SecondaryExtraType,
  type TurningPoint,
  type WicketType,
} from '@krikbuzz/shared';
import type { PgPool } from '../db/pool.js';
import type { MatchSummary, PersistedBall } from './match.repository.js';

export interface FullScorecardResponse {
  matchId: string;
  title: string;
  status: 'scheduled' | 'live' | 'completed';
  cycleId: string | null;
  cycleNumber: number;
  oversPerInnings: number;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  remainingLegalBalls: number;
  targetRuns: number | null;
  requiredRunRate: number | null;
  lastSeq: number;
  homeTeam: ScorecardTeamInfo | null;
  awayTeam: ScorecardTeamInfo | null;
  result: ScorecardMatchResult | null;
  innings: ScorecardInnings[];
  turningPoints?: TurningPoint[];
  recentBalls: PersistedBall[];
}

export interface ScorecardRepository {
  getFullScorecard(
    match: MatchSummary,
    recentBalls: PersistedBall[],
  ): Promise<FullScorecardResponse>;
}

interface MatchTeamsRow {
  home_team_id: string;
  home_short_code: string;
  home_name: string;
  home_primary_color: string;
  away_team_id: string;
  away_short_code: string;
  away_name: string;
  away_primary_color: string;
}

interface InningsRow {
  id: string;
  innings_number: 1 | 2;
  batting_team_id: string;
  bowling_team_id: string;
  total_runs: number;
  wickets: number;
  legal_balls: number;
  target_runs: number | null;
  status: 'pending' | 'live' | 'completed';
}

interface PlayerRow {
  id: string;
  team_id: string;
  name: string;
  role: PlayerRole;
  jersey_number: number;
}

interface CycleBallRow {
  innings_id: string;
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
  boundary_type: BoundaryType | null;
  free_hit_delivery: boolean | null;
  is_legal_delivery: boolean;
}

interface CacheEntry {
  cycleId: string | null;
  lastSeq: number;
  data: Omit<FullScorecardResponse, 'recentBalls'>;
}

export function createScorecardRepository(pool: PgPool): ScorecardRepository {
  // Small in-memory cache keyed by matchId -> { cycleId, lastSeq }
  // Prevents re-querying & re-aggregating balls on every fan refresh when no new delivery committed.
  const cache = new Map<string, CacheEntry>();

  return {
    async getFullScorecard(
      match: MatchSummary,
      recentBalls: PersistedBall[],
    ): Promise<FullScorecardResponse> {
      const cached = cache.get(match.id);
      if (cached && cached.cycleId === match.currentCycleId && cached.lastSeq === match.lastSeq) {
        return {
          ...cached.data,
          recentBalls,
        };
      }

      const maxLegalBalls = match.oversPerInnings * 6;
      const remainingLegalBalls = Math.max(0, maxLegalBalls - match.legalBalls);

      const base: Omit<FullScorecardResponse, 'recentBalls'> = {
        matchId: match.id,
        title: match.title,
        status: match.status,
        cycleId: match.currentCycleId,
        cycleNumber: match.cycleNumber,
        oversPerInnings: match.oversPerInnings,
        inningsNumber: match.inningsNumber,
        totalRuns: match.totalRuns,
        wickets: match.wickets,
        legalBalls: match.legalBalls,
        overs: match.overs,
        runRate: match.runRate,
        remainingLegalBalls,
        targetRuns: null,
        requiredRunRate: null,
        lastSeq: match.lastSeq,
        homeTeam: null,
        awayTeam: null,
        result: null,
        innings: [],
      };

      if (!match.currentCycleId) {
        cache.set(match.id, { cycleId: null, lastSeq: match.lastSeq, data: base });
        return { ...base, recentBalls };
      }

      const teamsRes = await pool.query<MatchTeamsRow>(
        `SELECT
           ht.id AS home_team_id,
           ht.short_code AS home_short_code,
           ht.name AS home_name,
           ht.primary_color AS home_primary_color,
           at.id AS away_team_id,
           at.short_code AS away_short_code,
           at.name AS away_name,
           at.primary_color AS away_primary_color
         FROM matches m
         JOIN teams ht ON ht.id = m.home_team_id
         JOIN teams at ON at.id = m.away_team_id
         WHERE m.id = $1`,
        [match.id],
      );

      const teamRow = teamsRes.rows[0];
      if (!teamRow) {
        return { ...base, recentBalls };
      }

      const homeTeam: ScorecardTeamInfo = {
        id: teamRow.home_team_id,
        shortCode: teamRow.home_short_code,
        name: teamRow.home_name,
        primaryColor: teamRow.home_primary_color,
      };
      const awayTeam: ScorecardTeamInfo = {
        id: teamRow.away_team_id,
        shortCode: teamRow.away_short_code,
        name: teamRow.away_name,
        primaryColor: teamRow.away_primary_color,
      };
      const teamById = new Map<string, ScorecardTeamInfo>([
        [homeTeam.id, homeTeam],
        [awayTeam.id, awayTeam],
      ]);

      const [inningsRes, playersRes, ballsRes] = await Promise.all([
        pool.query<InningsRow>(
          `SELECT id, innings_number, batting_team_id, bowling_team_id,
                  total_runs, wickets, legal_balls, target_runs, status
           FROM innings
           WHERE match_cycle_id = $1
           ORDER BY innings_number ASC`,
          [match.currentCycleId],
        ),
        pool.query<PlayerRow>(
          `SELECT id, team_id, name, role, jersey_number
           FROM players
           WHERE team_id IN ($1, $2)
           ORDER BY jersey_number ASC, name ASC`,
          [homeTeam.id, awayTeam.id],
        ),
        // Strictly scoped to match_cycle_id so previous demo cycles never mix into the scorecard.
        pool.query<CycleBallRow>(
          `SELECT innings_id, seq, over_number, delivery_index,
                  striker_id, non_striker_id, bowler_id,
                  batter_runs, extra_runs, extra_type,
                  secondary_extra_type, secondary_extra_runs,
                  total_runs, is_wicket, wicket_type, dismissed_player_id,
                  boundary_type, free_hit_delivery, is_legal_delivery
           FROM balls
           WHERE match_cycle_id = $1
           ORDER BY seq ASC`,
          [match.currentCycleId],
        ),
      ]);

      const squadByTeam = new Map<string, ScorecardPlayerRef[]>();
      for (const p of playersRes.rows) {
        const list = squadByTeam.get(p.team_id) ?? [];
        list.push({
          playerId: p.id,
          name: p.name,
          role: p.role,
          jerseyNumber: p.jersey_number,
        });
        squadByTeam.set(p.team_id, list);
      }

      const ballsByInnings = new Map<string, ScorecardBallInput[]>();
      for (const b of ballsRes.rows) {
        const list = ballsByInnings.get(b.innings_id) ?? [];
        list.push({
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
        });
        ballsByInnings.set(b.innings_id, list);
      }

      const innings: ScorecardInnings[] = inningsRes.rows.map((inn) =>
        buildScorecardInnings({
          inningsNumber: inn.innings_number,
          status: inn.status,
          battingTeam: teamById.get(inn.batting_team_id) ?? homeTeam,
          bowlingTeam: teamById.get(inn.bowling_team_id) ?? awayTeam,
          battingSquad: squadByTeam.get(inn.batting_team_id) ?? [],
          bowlingSquad: squadByTeam.get(inn.bowling_team_id) ?? [],
          persistedTotalRuns: inn.total_runs,
          persistedWickets: inn.wickets,
          persistedLegalBalls: inn.legal_balls,
          targetRuns: inn.target_runs,
          balls: ballsByInnings.get(inn.id) ?? [],
          ballsPerOver: 6,
        }),
      );

      const firstInnings = innings.find((i) => i.inningsNumber === 1);
      const secondInnings = innings.find((i) => i.inningsNumber === 2);
      const derivedTarget =
        secondInnings?.targetRuns ??
        (firstInnings && firstInnings.status === 'completed' ? firstInnings.totalRuns + 1 : null);
      const requiredRunRate =
        secondInnings && derivedTarget !== null
          ? calculateRequiredRunRate(derivedTarget, secondInnings.totalRuns, remainingLegalBalls)
          : null;
      const result = computeScorecardResult(firstInnings, secondInnings, match.oversPerInnings);
      const ballsByInningsNum = new Map<number, ScorecardBallInput[]>();
      for (const innRow of inningsRes.rows) {
        ballsByInningsNum.set(innRow.innings_number, ballsByInnings.get(innRow.id) ?? []);
      }
      const turningPoints = computeTurningPoints(innings, ballsByInningsNum);

      const data: Omit<FullScorecardResponse, 'recentBalls'> = {
        ...base,
        homeTeam,
        awayTeam,
        targetRuns: derivedTarget,
        requiredRunRate,
        result,
        innings,
        turningPoints,
      };

      cache.set(match.id, {
        cycleId: match.currentCycleId,
        lastSeq: match.lastSeq,
        data,
      });

      return { ...data, recentBalls };
    },
  };
}
