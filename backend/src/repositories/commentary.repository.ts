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

interface CommentaryRow {
  seq: string;
  match_id: string;
  match_cycle_id: string;
  innings_number: number;
  over_number: number;
  legal_ball_count: number;
  batter_runs: number;
  extra_runs: number;
  extra_type: ExtraType;
  total_runs: number;
  is_wicket: boolean;
  wicket_type: WicketType | null;
  boundary_type: BoundaryType | null;
  free_hit_delivery: boolean | null;
  bowled_at: Date;
  striker_name: string;
  bowler_name: string;
  commentary_text: string | null;
  status: 'pending' | 'generated' | 'failed' | 'fallback' | null;
  source: 'none' | 'ai' | 'fallback' | null;
  model_name: string | null;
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
  }): Promise<boolean>;
  listCommentary(params: {
    matchId: string;
    limit?: number;
    beforeSeq?: number;
  }): Promise<CommentaryListResponse>;
  getPlayerNames(playerIds: string[]): Promise<Map<string, string>>;
}

export function createCommentaryRepository(pool: PgPool): CommentaryRepository {
  return {
    async saveCommentaryBySeq(params): Promise<boolean> {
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
               updated_at = NOW()`,
        [
          params.matchId,
          params.seq,
          params.status,
          params.source,
          params.text,
          params.modelName,
          params.errorCode,
        ],
      );
      return (res.rowCount ?? 0) > 0;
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
           b.total_runs,
           b.is_wicket,
           b.wicket_type,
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
              totalRuns: row.total_runs,
              isWicket: row.is_wicket,
              wicketType: row.wicket_type,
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
