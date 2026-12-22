import type { PublicUser, UserRole } from '@krikbuzz/shared';
import type { PgPool } from '../db/pool.js';

export interface UserRecord extends PublicUser {
  passwordHash: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  password_hash: string;
}

function mapUserRow(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    passwordHash: row.password_hash,
  };
}

export interface UserRepository {
  createFan(input: { email: string; name: string; passwordHash: string }): Promise<UserRecord>;
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
}

export function createUserRepository(pool: PgPool): UserRepository {
  return {
    async createFan({ email, name, passwordHash }): Promise<UserRecord> {
      // Role is intentionally hardcoded to 'fan' at the persistence boundary.
      const result = await pool.query<UserRow>(
        `INSERT INTO users (name, email, password_hash, role)
         VALUES ($1, LOWER(TRIM($2)), $3, 'fan')
         RETURNING id, email, name, role, password_hash`,
        [name, email, passwordHash],
      );
      const row = result.rows[0];
      if (!row) {
        throw new Error('Failed to insert user record');
      }
      return mapUserRow(row);
    },

    async findByEmail(email: string): Promise<UserRecord | null> {
      const result = await pool.query<UserRow>(
        `SELECT id, email, name, role, password_hash
         FROM users
         WHERE LOWER(email) = LOWER(TRIM($1))
         LIMIT 1`,
        [email],
      );
      const row = result.rows[0];
      return row ? mapUserRow(row) : null;
    },

    async findById(id: string): Promise<UserRecord | null> {
      const result = await pool.query<UserRow>(
        `SELECT id, email, name, role, password_hash
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [id],
      );
      const row = result.rows[0];
      return row ? mapUserRow(row) : null;
    },
  };
}
