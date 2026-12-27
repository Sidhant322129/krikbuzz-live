import type {
  BoundaryType,
  CommentaryItem,
  CommentaryListResponse,
  CommentarySource,
  ExtraType,
  WicketType,
} from '@krikbuzz/shared';
import type { PgPool } from '../db/pool.js';
import { buildFallbackCommentary } from '../services/ai/commentary.service.js';

export interface CommentaryRow {
  seq: string;
  match_id: string;
  match_cycle_id: string;
  innings_number: number;
  over_number: number;
  legal_ball_count: number;
  batter_runs: number;
  extra_runs: number;
  extra_type: ExtraType;
  secondary_extra_type?: 'none' | 'bye' | 'leg_bye' | null;
  secondary_extra_runs?: number | null;
  total_runs: number;
  is_wicket: boolean;
  wicket_type: WicketType | null;
  dismissed_player_name: string | null;
  boundary_type: BoundaryType | null;
  free_hit_delivery: boolean | null;
  bowled_at: Date;
  striker_name: string;
  bowler_name: string;
  commentary_text: string | null;
  status: 'pending' | 'generated' | 'failed' | 'fallback' | null;
  source: 'none' | 'ai' | 'fallback' | null;
  model_name: string | null;
  error_code?: string | null;
}

export interface CommentaryCoverageStats {
  total: number;
  pending: number;
  generated: number;
  fallback: number;
  failed: number;
  missing: number;
  oldestPendingAgeMs: number;
  aiCoveragePct: number;
}

export interface PendingBacklogState {
  pendingCount: number;
  oldestPendingAgeMs: number;
}

export interface CommittedCoverageWindow {
  windowMinutes: number;
  startIso: string;
  endIso: string;
  totalCommitted: number;
  generated: number;
  fallback: number;
  pending: number;
  failed: number;
  missing: number;
  aiCoveragePct: number;
}

export interface CommentaryRepository {
  saveCommentaryBySeq(params: {
    matchId: string;
    seq: number;
    text: string;
    status: 'generated' | 'fallback' | 'failed';
    source: CommentarySource;
    modelName: string | null;
    errorCode: string | null;
    /** Optional lease token guarding against stale expired workers overwriting newer results. */
    expectedClaimToken?: string;
  }): Promise<boolean>;
  listCommentary(params: {
    matchId: string;
    limit?: number;
    beforeSeq?: number;
  }): Promise<CommentaryListResponse>;
  listPendingCommentary(matchId: string, limit?: number): Promise<CommentaryRow[]>;
  getPendingBacklogState?(matchId: string): Promise<PendingBacklogState>;
  claimPendingCommentary(
    matchId: string,
    limit?: number,
    leaseToken?: string,
    options?: { liveFirst?: boolean },
  ): Promise<CommentaryRow[]>;
  getCommentaryCoverageStats(matchId: string): Promise<CommentaryCoverageStats>;
  getCommittedCoverageWindow?(
    matchId: string,
    windowMinutes: number,
  ): Promise<CommittedCoverageWindow>;
  getPlayerNames(playerIds: string[]): Promise<Map<string, string>>;
}

export function createCommentaryRepository(pool: PgPool): CommentaryRepository {
  return {
    async saveCommentaryBySeq(params): Promise<boolean> {
      const claimGuard = params.expectedClaimToken
        ? `AND (
             (ball_commentary.status = 'pending'
               AND (ball_commentary.error_code = $8 OR ball_commentary.error_code IS NULL))
             OR (ball_commentary.source = 'fallback' AND EXCLUDED.source = 'ai')
           )`
        : '';

      const values: unknown[] = [
        params.matchId,
        params.seq,
        params.status,
        params.source,
        params.text,
        params.modelName,
        params.errorCode,
      ];
      if (params.expectedClaimToken) {
        values.push(`claimed:${params.expectedClaimToken}`);
      }

      const res = await pool.query(
        `INSERT INTO ball_commentary (ball_id, status, source, commentary_text, model_name, error_code)
         SELECT id, $3, $4, $5, $6, $7
         FROM balls
         WHERE match_id = $1 AND seq = $2
         ON CONFLICT (ball_id) DO UPDATE
           SET status = EXCLUDED.status,
               source = EXCLUDED.source,
               commentary_text = EXCLUDED.commentary_text,
               model_name = EXCLUDED.model_name,
               error_code = EXCLUDED.error_code,
               updated_at = NOW()
           WHERE NOT (ball_commentary.source = 'ai' AND EXCLUDED.source = 'fallback')
           ${claimGuard}`,
        values,
      );
      return (res.rowCount ?? 0) > 0;
    },

    async listPendingCommentary(matchId: string, limit = 10): Promise<CommentaryRow[]> {
      const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 50);
      const res = await pool.query<CommentaryRow>(
        `SELECT
           b.seq,
           b.match_id,
           b.match_cycle_id,
           i.innings_number,
           b.over_number,
           b.legal_ball_count,
           b.batter_runs,
           b.extra_runs,
           b.extra_type,
           b.secondary_extra_type,
           b.secondary_extra_runs,
           b.total_runs,
           b.is_wicket,
           b.wicket_type,
           pd.name AS dismissed_player_name,
           b.boundary_type,
           b.free_hit_delivery,
           b.bowled_at,
           ps.name AS striker_name,
           pb.name AS bowler_name,
           bc.commentary_text,
           bc.status,
           bc.source,
           bc.model_name,
           bc.error_code
         FROM ball_commentary bc
         INNER JOIN balls b ON b.id = bc.ball_id
         INNER JOIN innings i ON i.id = b.innings_id
         INNER JOIN players ps ON ps.id = b.striker_id
         INNER JOIN players pb ON pb.id = b.bowler_id
         LEFT JOIN players pd ON pd.id = b.dismissed_player_id
         WHERE b.match_id = $1
           AND bc.status = 'pending'
         ORDER BY b.seq ASC
         LIMIT $2`,
        [matchId, safeLimit],
      );
      return res.rows;
    },

    async getPendingBacklogState(matchId: string): Promise<PendingBacklogState> {
      const res = await pool.query<{ cnt: string; oldest_ms: string | null }>(
        `SELECT
           COUNT(*)::text AS cnt,
           COALESCE((EXTRACT(EPOCH FROM (NOW() - MIN(b.bowled_at))) * 1000)::bigint, 0)::text AS oldest_ms
         FROM ball_commentary bc
         INNER JOIN balls b ON b.id = bc.ball_id
         WHERE b.match_id = $1
           AND bc.status = 'pending'
           AND (
             bc.error_code IS NULL
             OR bc.error_code NOT LIKE 'claimed%'
             OR bc.updated_at < NOW() - INTERVAL '30 seconds'
           )`,
        [matchId],
      );
      return {
        pendingCount: Number(res.rows[0]?.cnt ?? 0),
        oldestPendingAgeMs: Math.max(0, Number(res.rows[0]?.oldest_ms ?? 0)),
      };
    },

    /**
     * Atomically claims pending commentary rows using FOR UPDATE SKIP LOCKED
     * with an expiring lease timestamp (30s) and optional lease token so
     * concurrent or stale workers never claim or overwrite each other's results.
     *
     * When `liveFirst` is enabled during backlog recovery (>60s old rows),
     * uses fair weighted slot reservation (`staleSlots = max(1, floor(limit / 3))`)
     * so live fans receive timely updates while older pending rows are
     * mathematically guaranteed to drain FIFO without starvation under sustained traffic.
     */
    async claimPendingCommentary(
      matchId: string,
      limit = 10,
      leaseToken?: string,
      options?: { liveFirst?: boolean },
    ): Promise<CommentaryRow[]> {
      const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 50);
      const claimMarker = leaseToken ? `claimed:${leaseToken}` : 'claimed';
      const useFairLiveFirst = Boolean(options?.liveFirst && safeLimit > 1);
      const staleSlots = Math.max(1, Math.floor(safeLimit / 3));
      const freshSlots = Math.max(1, safeLimit - staleSlots);

      const claimableSql = useFairLiveFirst
        ? `WITH candidates AS (
             SELECT
               bc.id,
               b.seq,
               (b.bowled_at < NOW() - INTERVAL '60 seconds') AS is_stale,
               ROW_NUMBER() OVER (
                 PARTITION BY (b.bowled_at < NOW() - INTERVAL '60 seconds')
                 ORDER BY b.seq ASC
               ) AS rn
             FROM ball_commentary bc
             INNER JOIN balls b ON b.id = bc.ball_id
             WHERE b.match_id = $1
               AND bc.status = 'pending'
               AND (
                 bc.error_code IS NULL
                 OR bc.error_code NOT LIKE 'claimed%'
                 OR bc.updated_at < NOW() - INTERVAL '30 seconds'
               )
           ),
           claimable AS (
             SELECT bc.id
             FROM ball_commentary bc
             INNER JOIN candidates r ON r.id = bc.id
             WHERE bc.status = 'pending'
               AND (
                 bc.error_code IS NULL
                 OR bc.error_code NOT LIKE 'claimed%'
                 OR bc.updated_at < NOW() - INTERVAL '30 seconds'
               )
             ORDER BY
               CASE
                 WHEN r.is_stale AND r.rn <= $4 THEN 0
                 WHEN (NOT r.is_stale) AND r.rn <= $5 THEN 0
                 ELSE 1
               END ASC,
               r.is_stale ASC,
               r.seq ASC
             LIMIT $2
             FOR UPDATE OF bc SKIP LOCKED
           )`
        : `WITH claimable AS (
             SELECT bc.id
             FROM ball_commentary bc
             INNER JOIN balls b ON b.id = bc.ball_id
             WHERE b.match_id = $1
               AND bc.status = 'pending'
               AND (
                 bc.error_code IS NULL
                 OR bc.error_code NOT LIKE 'claimed%'
                 OR bc.updated_at < NOW() - INTERVAL '30 seconds'
               )
             ORDER BY b.seq ASC
             LIMIT $2
             FOR UPDATE OF bc SKIP LOCKED
           )`;

      const queryParams: unknown[] = useFairLiveFirst
        ? [matchId, safeLimit, claimMarker, staleSlots, freshSlots]
        : [matchId, safeLimit, claimMarker];

      const res = await pool.query<CommentaryRow>(
        `${claimableSql},
         claimed AS (
           UPDATE ball_commentary bc
           SET error_code = $3,
               updated_at = NOW()
           FROM claimable c
           WHERE bc.id = c.id
           RETURNING bc.ball_id, bc.commentary_text, bc.status, bc.source, bc.model_name, bc.error_code
         )
         SELECT
           b.seq,
           b.match_id,
           b.match_cycle_id,
           i.innings_number,
           b.over_number,
           b.legal_ball_count,
           b.batter_runs,
           b.extra_runs,
           b.extra_type,
           b.secondary_extra_type,
           b.secondary_extra_runs,
           b.total_runs,
           b.is_wicket,
           b.wicket_type,
           pd.name AS dismissed_player_name,
           b.boundary_type,
           b.free_hit_delivery,
           b.bowled_at,
           ps.name AS striker_name,
           pb.name AS bowler_name,
           cl.commentary_text,
           cl.status,
           cl.source,
           cl.model_name,
           cl.error_code
         FROM claimed cl
         INNER JOIN balls b ON b.id = cl.ball_id
         INNER JOIN innings i ON i.id = b.innings_id
         INNER JOIN players ps ON ps.id = b.striker_id
         INNER JOIN players pb ON pb.id = b.bowler_id
         LEFT JOIN players pd ON pd.id = b.dismissed_player_id
         ORDER BY b.seq ASC`,
        queryParams,
      );
      return res.rows;
    },

    async getCommentaryCoverageStats(matchId: string): Promise<CommentaryCoverageStats> {
      const [statusRes, missingRes, ageRes] = await Promise.all([
        pool.query<{ status: string; cnt: string }>(
          `SELECT bc.status, COUNT(*)::text AS cnt
           FROM ball_commentary bc
           INNER JOIN balls b ON b.id = bc.ball_id
           WHERE b.match_id = $1
           GROUP BY bc.status`,
          [matchId],
        ),
        pool.query<{ missing_cnt: string }>(
          `SELECT COUNT(*)::text AS missing_cnt
           FROM balls b
           LEFT JOIN ball_commentary bc ON bc.ball_id = b.id
           WHERE b.match_id = $1
             AND bc.id IS NULL`,
          [matchId],
        ),
        pool.query<{ oldest_ms: string | null }>(
          `SELECT (EXTRACT(EPOCH FROM (NOW() - MIN(b.bowled_at))) * 1000)::bigint::text AS oldest_ms
           FROM ball_commentary bc
           INNER JOIN balls b ON b.id = bc.ball_id
           WHERE b.match_id = $1
             AND bc.status = 'pending'`,
          [matchId],
        ),
      ]);

      const counts = { pending: 0, generated: 0, fallback: 0, failed: 0 };
      for (const r of statusRes.rows) {
        if (r.status in counts) {
          counts[r.status as keyof typeof counts] = Number(r.cnt);
        }
      }
      const missing = Number(missingRes.rows[0]?.missing_cnt ?? 0);
      const oldestPendingAgeMs = Math.max(0, Number(ageRes.rows[0]?.oldest_ms ?? 0));
      const total = counts.pending + counts.generated + counts.fallback + counts.failed + missing;
      const aiCoveragePct = total > 0 ? Number(((counts.generated * 100) / total).toFixed(2)) : 0;
      return { total, ...counts, missing, oldestPendingAgeMs, aiCoveragePct };
    },

    async getCommittedCoverageWindow(
      matchId: string,
      windowMinutes: number,
    ): Promise<CommittedCoverageWindow> {
      const safeWindow = Math.min(Math.max(1, Math.floor(windowMinutes)), 60 * 24 * 30);
      const endMs = Date.now();
      const startIso = new Date(endMs - safeWindow * 60_000).toISOString();
      const endIso = new Date(endMs).toISOString();
      const res = await pool.query<{ status: string | null; cnt: string }>(
        `SELECT bc.status, COUNT(*)::text AS cnt
         FROM balls b
         LEFT JOIN ball_commentary bc ON bc.ball_id = b.id
         WHERE b.match_id = $1
           AND b.bowled_at >= NOW() - make_interval(mins => $2)
         GROUP BY bc.status`,
        [matchId, safeWindow],
      );
      const counts = { pending: 0, generated: 0, fallback: 0, failed: 0, missing: 0 };
      for (const r of res.rows) {
        if (r.status === null) counts.missing += Number(r.cnt);
        else if (r.status in counts) counts[r.status as keyof typeof counts] = Number(r.cnt);
      }
      const totalCommitted =
        counts.pending + counts.generated + counts.fallback + counts.failed + counts.missing;
      const aiCoveragePct =
        totalCommitted > 0 ? Number(((counts.generated * 100) / totalCommitted).toFixed(2)) : 0;
      return {
        windowMinutes: safeWindow,
        startIso,
        endIso,
        totalCommitted,
        ...counts,
        aiCoveragePct,
      };
    },

    async listCommentary(params): Promise<CommentaryListResponse> {
      const limit = Math.min(Math.max(1, Math.floor(params.limit ?? 20)), 50);
      const matchRes = await pool.query<{ current_cycle_id: string | null }>(
        'SELECT current_cycle_id FROM matches WHERE id = $1',
        [params.matchId],
      );
      const cycleId = matchRes.rows[0]?.current_cycle_id ?? null;
      if (!cycleId) {
        return { matchId: params.matchId, cycleId: null, items: [], nextBeforeSeq: null };
      }

      const args: unknown[] = [params.matchId, cycleId];
      let seqFilter = '';
      if (params.beforeSeq && params.beforeSeq > 0) {
        args.push(params.beforeSeq);
        seqFilter = `AND b.seq < $${args.length}`;
      }
      args.push(limit + 1);

      const res = await pool.query<CommentaryRow>(
        `SELECT
           b.seq,
           b.match_id,
           b.match_cycle_id,
           i.innings_number,
           b.over_number,
           b.legal_ball_count,
           b.batter_runs,
           b.extra_runs,
           b.extra_type,
           b.secondary_extra_type,
           b.secondary_extra_runs,
           b.total_runs,
           b.is_wicket,
           b.wicket_type,
           pd.name AS dismissed_player_name,
           b.boundary_type,
           b.free_hit_delivery,
           b.bowled_at,
           ps.name AS striker_name,
           pb.name AS bowler_name,
           bc.commentary_text,
           bc.status,
           bc.source,
           bc.model_name
         FROM balls b
         INNER JOIN innings i ON i.id = b.innings_id
         INNER JOIN players ps ON ps.id = b.striker_id
         INNER JOIN players pb ON pb.id = b.bowler_id
         LEFT JOIN players pd ON pd.id = b.dismissed_player_id
         LEFT JOIN ball_commentary bc ON bc.ball_id = b.id
         WHERE b.match_id = $1
           AND b.match_cycle_id = $2
           ${seqFilter}
         ORDER BY b.seq DESC
         LIMIT $${args.length}`,
        args,
      );

      const hasMore = res.rows.length > limit;
      const rows = hasMore ? res.rows.slice(0, limit) : res.rows;

      const items: CommentaryItem[] = rows.map((row) => {
        const seq = Number(row.seq);
        const hasPersisted = Boolean(row.commentary_text && row.source && row.source !== 'none');
        const text = hasPersisted
          ? row.commentary_text!
          : buildFallbackCommentary({
              matchId: row.match_id,
              cycleId: row.match_cycle_id,
              seq,
              inningsNumber: row.innings_number,
              overNumber: row.over_number,
              legalBallCount: row.legal_ball_count,
              batterName: row.striker_name,
              bowlerName: row.bowler_name,
              batterRuns: row.batter_runs,
              extraRuns: row.extra_runs,
              extraType: row.extra_type,
              secondaryExtraType: row.secondary_extra_type ?? 'none',
              secondaryExtraRuns: row.secondary_extra_runs ?? 0,
              totalRuns: row.total_runs,
              isWicket: row.is_wicket,
              wicketType: row.wicket_type,
              dismissedPlayerName: row.dismissed_player_name,
              boundaryType: row.boundary_type ?? 'none',
              freeHitDelivery: Boolean(row.free_hit_delivery),
            });

        return {
          seq,
          matchId: row.match_id,
          cycleId: row.match_cycle_id,
          inningsNumber: row.innings_number,
          overNumber: row.over_number,
          legalBallCount: row.legal_ball_count,
          totalRuns: row.total_runs,
          isWicket: row.is_wicket,
          boundaryType: row.boundary_type ?? 'none',
          text,
          source: hasPersisted && row.source === 'ai' ? 'ai' : 'fallback',
          status: hasPersisted && row.status ? row.status : 'fallback',
          modelName: hasPersisted ? row.model_name : null,
          bowledAt:
            row.bowled_at instanceof Date ? row.bowled_at.toISOString() : String(row.bowled_at),
        };
      });

      return {
        matchId: params.matchId,
        cycleId,
        items,
        nextBeforeSeq: hasMore && items.length > 0 ? items[items.length - 1]!.seq : null,
      };
    },

    async getPlayerNames(playerIds: string[]): Promise<Map<string, string>> {
      const map = new Map<string, string>();
      if (playerIds.length === 0) return map;
      const res = await pool.query<{ id: string; name: string }>(
        'SELECT id, name FROM players WHERE id = ANY($1::uuid[])',
        [playerIds],
      );
      for (const row of res.rows) map.set(row.id, row.name);
      return map;
    },
  };
}
