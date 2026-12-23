import type { PushSubscriptionRequest } from '@krikbuzz/shared';
import type { PgPool } from '../db/pool.js';

export interface StoredPushSubscription {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushRepository {
  upsertSubscription(userId: string, sub: PushSubscriptionRequest): Promise<{ id: string }>;
  removeSubscription(userId: string, endpoint?: string): Promise<number>;
  removeByEndpoint(endpoint: string): Promise<number>;
  listAllSubscriptions(): Promise<StoredPushSubscription[]>;
}

interface PushRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function createPushRepository(pool: PgPool): PushRepository {
  return {
    async upsertSubscription(
      userId: string,
      sub: PushSubscriptionRequest,
    ): Promise<{ id: string }> {
      const res = await pool.query<{ id: string }>(
        `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (endpoint) DO UPDATE
           SET user_id = EXCLUDED.user_id,
               p256dh = EXCLUDED.p256dh,
               auth = EXCLUDED.auth
         RETURNING id`,
        [userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth],
      );
      return { id: res.rows[0]!.id };
    },

    async removeSubscription(userId: string, endpoint?: string): Promise<number> {
      if (endpoint) {
        const res = await pool.query(
          'DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2',
          [userId, endpoint],
        );
        return res.rowCount ?? 0;
      }
      const res = await pool.query('DELETE FROM push_subscriptions WHERE user_id = $1', [userId]);
      return res.rowCount ?? 0;
    },

    async removeByEndpoint(endpoint: string): Promise<number> {
      const res = await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [
        endpoint,
      ]);
      return res.rowCount ?? 0;
    },

    async listAllSubscriptions(): Promise<StoredPushSubscription[]> {
      const res = await pool.query<PushRow>(
        'SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions',
      );
      return res.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        endpoint: r.endpoint,
        p256dh: r.p256dh,
        auth: r.auth,
      }));
    },
  };
}
