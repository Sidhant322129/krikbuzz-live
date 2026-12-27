import {
  buildScorecardInnings,
  calculateRequiredRunRate,
  calculateRunRate,
  computeScorecardResult,
  computeTurningPoints,
  formatOvers,
  type BoundaryType,
  type ExtraType,
  type MatchState,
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
import type { PgPool, PgPoolClient } from '../db/pool.js';
import type { MatchSummary, PersistedBall } from './match.repository.js';

export interface FullScorecardResponse {
  matchId: string;
  title: string;
  status: 'scheduled' | 'live' | 'completed';
  cycleId: string | null;
  cycleNumber: number;
  oversPerInnings: number;
  maxWickets?: number;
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
  /**
   * Executes ALL scorecard queries (match header, teams, innings, players, cycle balls,
   * recent balls, turning points) inside ONE PostgreSQL REPEATABLE READ READ ONLY snapshot
   * so concurrent commits can NEVER produce torn scores or mismatched sequence watermarks.
   */
  getConsistentScorecard?(matchId: string): Promise<FullScorecardResponse | null>;
}

interface MatchSnapshotRow {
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
  current_state: MatchState | null;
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
  id?: string;
  match_id?: string;
  match_cycle_id?: string;
  innings_id: string;
  innings_number?: number;
  seq: string;
  over_number: number;
  delivery_index: number;
  legal_ball_count?: number;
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
  completed_runs: number | null;
  batters_crossed: boolean | null;
  next_batter_id: string | null;
  bowled_at?: Date;
}

interface CacheEntry {
  cycleId: string | null;
  lastSeq: number;
  inningsNumber: number;
  status: string;
  strikerId: string | null;
  nonStrikerId: string | null;
  currentBowlerId: string | null;
  hasAuthoritativeState?: boolean;
  data: Omit<FullScorecardResponse, 'recentBalls'>;
  recentBalls?: PersistedBall[];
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
    i.legal_balls,
    m.current_state
  FROM matches m
  LEFT JOIN match_cycles mc ON mc.id = m.current_cycle_id
  LEFT JOIN LATERAL (
    SELECT innings_number, total_runs, wickets, legal_balls
    FROM innings
    WHERE match_cycle_id = mc.id
    ORDER BY (status = 'live') DESC, innings_number DESC
    LIMIT 1
  ) i ON TRUE
  WHERE m.id = $1
`;

function mapMatchRow(row: MatchSnapshotRow): MatchSummary {
  const legalBalls = row.legal_balls ?? 0;
  const totalRuns = row.total_runs ?? 0;
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    isDemo: row.is_demo,
    oversPerInnings: row.overs_per_innings,
    lastSeq: Number(row.last_seq),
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

function mapRecentBall(
  b: CycleBallRow,
  matchId: string,
  cycleId: string,
  inningsNumById: Map<string, number>,
): PersistedBall {
  return {
    id: b.id ?? `${matchId}:${b.seq}`,
    matchId: b.match_id ?? matchId,
    matchCycleId: b.match_cycle_id ?? cycleId,
    inningsId: b.innings_id,
    inningsNumber: b.innings_number ?? inningsNumById.get(b.innings_id) ?? 1,
    seq: Number(b.seq),
    overNumber: b.over_number,
    deliveryIndex: b.delivery_index,
    legalBallCount: b.legal_ball_count ?? 0,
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
    boundaryType: b.boundary_type ?? 'none',
    freeHitDelivery: Boolean(b.free_hit_delivery),
    isLegalDelivery: b.is_legal_delivery,
    bowledAt:
      b.bowled_at instanceof Date
        ? b.bowled_at.toISOString()
        : String(b.bowled_at ?? new Date().toISOString()),
  };
}

export function createScorecardRepository(pool: PgPool): ScorecardRepository {
  // Small in-memory cache keyed by matchId -> { cycleId, lastSeq }.
  // Stores immutable aggregates AND recentBalls at that exact committed watermark.
  const cache = new Map<string, CacheEntry>();

  async function buildFromQueryable(
    queryable: Pick<PgPoolClient, 'query'>,
    match: MatchSummary,
    suppliedRecentBalls?: PersistedBall[],
    currentState?: MatchState | null,
  ): Promise<{ data: Omit<FullScorecardResponse, 'recentBalls'>; recentBalls: PersistedBall[] }> {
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
      turningPoints: [],
    };

    if (!match.currentCycleId) {
      return { data: base, recentBalls: suppliedRecentBalls ?? [] };
    }

    // Sequential queries on the single REPEATABLE READ client (node-postgres forbids parallel queries per client).
    const teamsRes = await queryable.query<MatchTeamsRow>(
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
      return { data: base, recentBalls: suppliedRecentBalls ?? [] };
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

    const inningsRes = await queryable.query<InningsRow>(
      `SELECT id, innings_number, batting_team_id, bowling_team_id,
              total_runs, wickets, legal_balls, target_runs, status
       FROM innings
       WHERE match_cycle_id = $1
       ORDER BY innings_number ASC`,
      [match.currentCycleId],
    );

    const playersRes = await queryable.query<PlayerRow>(
      `SELECT id, team_id, name, role, jersey_number
       FROM players
       WHERE team_id IN ($1, $2)
       ORDER BY jersey_number ASC, name ASC`,
      [homeTeam.id, awayTeam.id],
    );

    // Strictly scoped to match_cycle_id AND seq <= match.lastSeq at this exact snapshot watermark.
    const ballsRes = await queryable.query<CycleBallRow>(
      `SELECT id, match_id, match_cycle_id, innings_id, seq, over_number, delivery_index,
              legal_ball_count, striker_id, non_striker_id, bowler_id,
              batter_runs, extra_runs, extra_type,
              secondary_extra_type, secondary_extra_runs,
              total_runs, is_wicket, wicket_type, dismissed_player_id,
              boundary_type, free_hit_delivery, is_legal_delivery,
              completed_runs, batters_crossed, next_batter_id, bowled_at
       FROM balls
       WHERE match_cycle_id = $1
         AND seq <= $2
       ORDER BY seq ASC`,
      [match.currentCycleId, match.lastSeq],
    );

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

    const inningsNumById = new Map<string, number>();
    for (const inn of inningsRes.rows) {
      inningsNumById.set(inn.id, inn.innings_number);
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
        completedRuns: b.completed_runs,
        battersCrossed: Boolean(b.batters_crossed),
        boundaryType: b.boundary_type ?? 'none',
        nextBatterId: b.next_batter_id,
      });
      ballsByInnings.set(b.innings_id, list);
    }

    const stateMatchesMatch = Boolean(
      currentState &&
      currentState.phase !== 'completed' &&
      (match.lastSeq === 0
        ? currentState.lastSeq === null || currentState.lastSeq === 0
        : currentState.lastSeq === match.lastSeq),
    );

    const homeSquad = squadByTeam.get(homeTeam.id) ?? [];
    const awaySquad = squadByTeam.get(awayTeam.id) ?? [];
    const squadDerivedMaxWickets =
      homeSquad.length >= 2 && awaySquad.length >= 2
        ? Math.min(10, homeSquad.length - 1, awaySquad.length - 1)
        : 10;
    const resolvedMaxWickets = currentState?.config.maxWickets ?? squadDerivedMaxWickets;
    const ballsPerOver = currentState?.config.ballsPerOver ?? 6;

    const innings: ScorecardInnings[] = inningsRes.rows.map((inn) => {
      const useAuthoritativeState =
        inn.status === 'live' &&
        stateMatchesMatch &&
        currentState?.currentInnings.inningsNumber === inn.innings_number;

      return buildScorecardInnings({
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
        ballsPerOver,
        maxWickets: resolvedMaxWickets,
        ...(useAuthoritativeState && currentState
          ? {
              strikerId: currentState.currentInnings.strikerId,
              nonStrikerId: currentState.currentInnings.nonStrikerId,
              currentBowlerId: currentState.currentInnings.currentBowlerId,
            }
          : {}),
      });
    });

    const firstInnings = innings.find((i) => i.inningsNumber === 1);
    const secondInnings = innings.find((i) => i.inningsNumber === 2);
    const derivedTarget =
      secondInnings?.targetRuns ??
      (firstInnings && firstInnings.status === 'completed' ? firstInnings.totalRuns + 1 : null);
    const requiredRunRate =
      secondInnings && derivedTarget !== null
        ? calculateRequiredRunRate(derivedTarget, secondInnings.totalRuns, remainingLegalBalls)
        : null;
    const result = computeScorecardResult(
      firstInnings,
      secondInnings,
      match.oversPerInnings,
      ballsPerOver,
      resolvedMaxWickets,
    );
    const ballsByInningsNum = new Map<number, ScorecardBallInput[]>();
    for (const innRow of inningsRes.rows) {
      ballsByInningsNum.set(innRow.innings_number, ballsByInnings.get(innRow.id) ?? []);
    }
    const turningPoints = computeTurningPoints(innings, ballsByInningsNum);

    // Derive recentBalls from the exact same cycle/snapshot watermark so headers, tables & chips agree.
    const recentBalls =
      suppliedRecentBalls ??
      ballsRes.rows
        .slice(-12)
        .map((b) => mapRecentBall(b, match.id, match.currentCycleId!, inningsNumById));

    const data: Omit<FullScorecardResponse, 'recentBalls'> = {
      ...base,
      maxWickets: resolvedMaxWickets,
      homeTeam,
      awayTeam,
      targetRuns: derivedTarget,
      requiredRunRate,
      result,
      innings,
      turningPoints,
    };

    return { data, recentBalls };
  }

  return {
    async getFullScorecard(
      match: MatchSummary,
      recentBalls: PersistedBall[],
    ): Promise<FullScorecardResponse> {
      const cached = cache.get(match.id);
      if (
        cached &&
        cached.cycleId === match.currentCycleId &&
        cached.lastSeq === match.lastSeq &&
        cached.inningsNumber === match.inningsNumber &&
        cached.status === match.status
      ) {
        return {
          ...cached.data,
          recentBalls,
        };
      }

      const built = await buildFromQueryable(pool, match, recentBalls);
      cache.set(match.id, {
        cycleId: match.currentCycleId,
        lastSeq: match.lastSeq,
        inningsNumber: match.inningsNumber,
        status: match.status,
        strikerId: null,
        nonStrikerId: null,
        currentBowlerId: null,
        data: built.data,
        recentBalls: built.recentBalls,
      });
      return { ...built.data, recentBalls: built.recentBalls };
    },

    async getConsistentScorecard(matchId: string): Promise<FullScorecardResponse | null> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ');
        const mRes = await client.query<MatchSnapshotRow>(MATCH_SUMMARY_SQL, [matchId]);
        const row = mRes.rows[0];
        if (!row) {
          await client.query('COMMIT');
          return null;
        }
        const match = mapMatchRow(row);
        const curStrikerId = row.current_state?.currentInnings.strikerId ?? null;
        const curNonStrikerId = row.current_state?.currentInnings.nonStrikerId ?? null;
        const curBowlerId = row.current_state?.currentInnings.currentBowlerId ?? null;

        const cached = cache.get(match.id);
        if (
          cached &&
          cached.cycleId === match.currentCycleId &&
          cached.lastSeq === match.lastSeq &&
          cached.inningsNumber === match.inningsNumber &&
          cached.status === match.status &&
          cached.strikerId === curStrikerId &&
          cached.nonStrikerId === curNonStrikerId &&
          cached.currentBowlerId === curBowlerId &&
          cached.recentBalls !== undefined &&
          (cached.hasAuthoritativeState || !row.current_state)
        ) {
          await client.query('COMMIT');
          return {
            ...cached.data,
            recentBalls: cached.recentBalls,
          };
        }

        const built = await buildFromQueryable(client, match, undefined, row.current_state);
        await client.query('COMMIT');

        cache.set(match.id, {
          cycleId: match.currentCycleId,
          lastSeq: match.lastSeq,
          inningsNumber: match.inningsNumber,
          status: match.status,
          strikerId: curStrikerId,
          nonStrikerId: curNonStrikerId,
          currentBowlerId: curBowlerId,
          hasAuthoritativeState: Boolean(row.current_state),
          data: built.data,
          recentBalls: built.recentBalls,
        });
        return { ...built.data, recentBalls: built.recentBalls };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
  };
}
