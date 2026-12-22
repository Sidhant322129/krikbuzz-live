import type { ChatHistoryResponse, PublicChatMessage } from '@krikbuzz/shared';
import type { PgPool } from '../db/pool.js';

interface ChatRow {
  id: string;
  match_id: string;
  user_id: string;
  display_name: string;
  content: string;
  created_at: Date;
  cursor_ts?: string;
}

function mapChatRow(row: ChatRow): PublicChatMessage {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    displayName: row.display_name,
    text: row.content,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

function encodeCursor(createdAtIso: string, id: string): string {
  return Buffer.from(`${createdAtIso}|${id}`, 'utf8').toString('base64url');
}

function decodeCursor(raw: string): { createdAt: string; id: string } | null {
  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    const sep = decoded.indexOf('|');
    if (sep <= 0) return null;
    const createdAt = decoded.slice(0, sep);
    const id = decoded.slice(sep + 1);
    if (!createdAt || !id || Number.isNaN(Date.parse(createdAt))) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

export interface ChatRepository {
  insertApprovedMessage(params: {
    matchId: string;
    userId: string;
    text: string;
    moderationReason: string;
  }): Promise<PublicChatMessage>;
  listApprovedMessages(params: {
    matchId: string;
    limit?: number;
    cursor?: string;
  }): Promise<ChatHistoryResponse>;
}

export function createChatRepository(pool: PgPool): ChatRepository {
  return {
    async insertApprovedMessage(params): Promise<PublicChatMessage> {
      const res = await pool.query<ChatRow>(
        `WITH inserted AS (
           INSERT INTO chat_messages (match_id, user_id, content, moderation_status, moderation_reason)
           VALUES ($1, $2, $3, 'approved', $4)
           RETURNING id, match_id, user_id, content, created_at
         )
         SELECT
           i.id,
           i.match_id,
           i.user_id,
           u.name AS display_name,
           i.content,
           i.created_at
         FROM inserted i
         INNER JOIN users u ON u.id = i.user_id`,
        [params.matchId, params.userId, params.text, params.moderationReason],
      );
      return mapChatRow(res.rows[0]!);
    },

    async listApprovedMessages(params): Promise<ChatHistoryResponse> {
      const limit = Math.min(Math.max(1, Math.floor(params.limit ?? 30)), 100);
      const decoded = params.cursor ? decodeCursor(params.cursor) : null;

      let res;
      if (decoded) {
        res = await pool.query<ChatRow>(
          `SELECT
             c.id,
             c.match_id,
             c.user_id,
             u.name AS display_name,
             c.content,
             c.created_at,
             to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
           FROM chat_messages c
           INNER JOIN users u ON u.id = c.user_id
           WHERE c.match_id = $1
             AND c.moderation_status = 'approved'
             AND (c.created_at, c.id) < ($2::timestamptz, $3::uuid)
           ORDER BY c.created_at DESC, c.id DESC
           LIMIT $4`,
          [params.matchId, decoded.createdAt, decoded.id, limit + 1],
        );
      } else {
        res = await pool.query<ChatRow>(
          `SELECT
             c.id,
             c.match_id,
             c.user_id,
             u.name AS display_name,
             c.content,
             c.created_at,
             to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
           FROM chat_messages c
           INNER JOIN users u ON u.id = c.user_id
           WHERE c.match_id = $1
             AND c.moderation_status = 'approved'
           ORDER BY c.created_at DESC, c.id DESC
           LIMIT $2`,
          [params.matchId, limit + 1],
        );
      }

      const hasMore = res.rows.length > limit;
      const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows;
      const messages = pageRows.map(mapChatRow);
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor(
              last.cursor_ts ??
                (last.created_at instanceof Date
                  ? last.created_at.toISOString()
                  : String(last.created_at)),
              last.id,
            )
          : null;

      return {
        matchId: params.matchId,
        messages,
        nextCursor,
      };
    },
  };
}
