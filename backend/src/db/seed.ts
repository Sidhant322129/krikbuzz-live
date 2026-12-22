import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { closePool, createPool, type PgPool } from './pool.js';
import { withTransaction } from './transaction.js';

interface SeedPlayer {
  name: string;
  role: 'batter' | 'bowler' | 'all_rounder' | 'wicket_keeper';
  jerseyNumber: number;
}

const HOME_TEAM = {
  shortCode: 'MM',
  name: 'Mumbai Mariners (Simulated)',
  primaryColor: '#0284c7',
};

const AWAY_TEAM = {
  shortCode: 'BB',
  name: 'Bengaluru Blaze (Simulated)',
  primaryColor: '#10b981',
};

const HOME_PLAYERS: SeedPlayer[] = [
  { name: 'Aarav Mehta', role: 'batter', jerseyNumber: 7 },
  { name: 'Rohan Kulkarni', role: 'batter', jerseyNumber: 18 },
  { name: 'Kabir Nair', role: 'wicket_keeper', jerseyNumber: 1 },
  { name: 'Vivaan Shah', role: 'batter', jerseyNumber: 45 },
  { name: 'Siddharth Rao', role: 'all_rounder', jerseyNumber: 12 },
  { name: 'Aditya Joshi', role: 'all_rounder', jerseyNumber: 33 },
  { name: 'Devansh Patil', role: 'bowler', jerseyNumber: 93 },
  { name: 'Nikhil Verma', role: 'bowler', jerseyNumber: 24 },
  { name: 'Pranav Iyer', role: 'bowler', jerseyNumber: 19 },
  { name: 'Harsh Deshmukh', role: 'bowler', jerseyNumber: 56 },
  { name: 'Kunal Bansal', role: 'bowler', jerseyNumber: 99 },
];

const AWAY_PLAYERS: SeedPlayer[] = [
  { name: 'Arjun Reddy', role: 'batter', jerseyNumber: 10 },
  { name: 'Karthik Gowda', role: 'batter', jerseyNumber: 21 },
  { name: 'Ishaan Bhat', role: 'wicket_keeper', jerseyNumber: 17 },
  { name: 'Vikram Shetty', role: 'batter', jerseyNumber: 4 },
  { name: 'Anirudh Menon', role: 'all_rounder', jerseyNumber: 8 },
  { name: 'Tarun Hegde', role: 'all_rounder', jerseyNumber: 27 },
  { name: 'Sameer Khan', role: 'bowler', jerseyNumber: 14 },
  { name: 'Varun Das', role: 'bowler', jerseyNumber: 31 },
  { name: 'Raghav Murthy', role: 'bowler', jerseyNumber: 77 },
  { name: 'Tanmay Kapoor', role: 'bowler', jerseyNumber: 62 },
  { name: 'Yashwant Kumar', role: 'bowler', jerseyNumber: 88 },
];

export interface SeedSummary {
  matchId: string;
  cycleId: string;
  inningsId: string;
}

/**
 * Safely repeatable synthetic seed for the public 'demo' match.
 * Uses fictional player names and makes no real-world performance claims.
 */
export async function seedDatabase(pool: PgPool): Promise<SeedSummary> {
  return withTransaction(pool, async (client) => {
    const homeTeamRes = await client.query<{ id: string }>(
      `INSERT INTO teams (short_code, name, primary_color)
       VALUES ($1, $2, $3)
       ON CONFLICT (short_code) DO UPDATE SET name = EXCLUDED.name, primary_color = EXCLUDED.primary_color
       RETURNING id`,
      [HOME_TEAM.shortCode, HOME_TEAM.name, HOME_TEAM.primaryColor],
    );
    const awayTeamRes = await client.query<{ id: string }>(
      `INSERT INTO teams (short_code, name, primary_color)
       VALUES ($1, $2, $3)
       ON CONFLICT (short_code) DO UPDATE SET name = EXCLUDED.name, primary_color = EXCLUDED.primary_color
       RETURNING id`,
      [AWAY_TEAM.shortCode, AWAY_TEAM.name, AWAY_TEAM.primaryColor],
    );

    const homeTeamId = homeTeamRes.rows[0]?.id;
    const awayTeamId = awayTeamRes.rows[0]?.id;
    if (!homeTeamId || !awayTeamId) {
      throw new Error('Failed to upsert seed teams');
    }

    for (const player of HOME_PLAYERS) {
      await client.query(
        `INSERT INTO players (team_id, name, role, jersey_number)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (team_id, jersey_number) DO NOTHING`,
        [homeTeamId, player.name, player.role, player.jerseyNumber],
      );
    }

    for (const player of AWAY_PLAYERS) {
      await client.query(
        `INSERT INTO players (team_id, name, role, jersey_number)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (team_id, jersey_number) DO NOTHING`,
        [awayTeamId, player.name, player.role, player.jerseyNumber],
      );
    }

    await client.query(
      `INSERT INTO matches (id, title, home_team_id, away_team_id, status, overs_per_innings, is_demo)
       VALUES ('demo', 'Mumbai Mariners vs Bengaluru Blaze (Simulated Demo)', $1, $2, 'live', 20, TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [homeTeamId, awayTeamId],
    );

    const cycleRes = await client.query<{ id: string }>(
      `INSERT INTO match_cycles (match_id, cycle_number, status)
       VALUES ('demo', 1, 'live')
       ON CONFLICT (match_id, cycle_number) DO UPDATE SET match_id = EXCLUDED.match_id
       RETURNING id`,
    );
    const cycleId = cycleRes.rows[0]?.id;
    if (!cycleId) {
      throw new Error('Failed to upsert initial demo match cycle');
    }

    await client.query(
      `UPDATE matches
       SET current_cycle_id = $1
       WHERE id = 'demo' AND current_cycle_id IS NULL`,
      [cycleId],
    );

    const inningsRes = await client.query<{ id: string }>(
      `INSERT INTO innings (match_cycle_id, innings_number, batting_team_id, bowling_team_id, status)
       VALUES ($1, 1, $2, $3, 'live')
       ON CONFLICT (match_cycle_id, innings_number) DO UPDATE SET match_cycle_id = EXCLUDED.match_cycle_id
       RETURNING id`,
      [cycleId, homeTeamId, awayTeamId],
    );
    const inningsId = inningsRes.rows[0]?.id;
    if (!inningsId) {
      throw new Error('Failed to upsert initial demo innings');
    }

    return {
      matchId: 'demo',
      cycleId,
      inningsId,
    };
  });
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const pool = createPool(env, logger);

  if (!pool) {
    logger.error('DATABASE_URL is required to seed the database');
    process.exit(1);
  }

  seedDatabase(pool)
    .then((summary) => {
      logger.info('Database seed completed', {
        matchId: summary.matchId,
        cycleId: summary.cycleId,
        inningsId: summary.inningsId,
      });
    })
    .catch((err: unknown) => {
      logger.error('Database seed failed', {
        message: err instanceof Error ? err.message : 'Unknown error',
      });
      process.exitCode = 1;
    })
    .finally(async () => {
      await closePool(pool, logger);
    });
}
