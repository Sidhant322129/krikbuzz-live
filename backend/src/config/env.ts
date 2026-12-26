import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_ENV_FILE = path.join(BACKEND_ROOT, '.env');

/**
 * Loads backend/.env via Node.js 22 native process.loadEnvFile when present.
 * Never overwrites already-set process.env variables (so Render env vars always win).
 * Works identically whether invoked from monorepo root or backend/ workspace.
 */
export function loadLocalEnvFile(envFilePath: string = DEFAULT_ENV_FILE): boolean {
  if (!fs.existsSync(envFilePath)) {
    return false;
  }
  process.loadEnvFile(envFilePath);
  return true;
}

/**
 * Resolves a path relative to the backend/ package root if not already absolute.
 */
export function resolveBackendPath(targetPath: string): string {
  return path.isAbsolute(targetPath) ? targetPath : path.resolve(BACKEND_ROOT, targetPath);
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1).optional(),
  SUPABASE_CA_CERT_PATH: z.string().min(1).optional(),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
  PG_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(5000),
  PG_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters').optional(),
  JWT_EXPIRES_IN: z.string().min(1).default('24h'),
  JWT_ISSUER: z.string().min(1).default('krikbuzz-live'),
  JWT_AUDIENCE: z.string().min(1).default('krikbuzz-live-api'),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),
  DEMO_FAN_EMAIL: z.string().email().optional(),
  DEMO_FAN_PASSWORD: z.string().min(8).optional(),
  DEMO_FAN_NAME: z.string().min(1).max(120).optional(),
  ADMIN_SEED_EMAIL: z.string().email().optional(),
  ADMIN_SEED_PASSWORD: z.string().min(8).optional(),
  ADMIN_SEED_NAME: z.string().min(1).max(120).optional(),
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(true),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(2500),
  DEMO_MATCH_ID: z.string().min(1).max(64).default('demo'),
  REDIS_URL: z.string().min(1).optional(),
  REDIS_KEY_PREFIX: z.string().min(1).max(64).default('krikbuzz:'),
  APP_ORIGIN: z.string().min(1).optional(),
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  AI_ENABLED: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(true),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(5000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(2),
  AI_ROUTING_MODE: z
    .enum(['primary_only', 'failover', 'secondary_only', 'cloudflare_only'])
    .default('primary_only'),
  AI_SECONDARY_ENABLED: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
  AI_SECONDARY_PROVIDER_NAME: z.string().min(1).max(64).default('openai_compatible'),
  AI_SECONDARY_BASE_URL: z.string().min(1).optional(),
  AI_SECONDARY_API_KEY: z.string().min(1).optional(),
  AI_SECONDARY_MODEL: z.string().min(1).optional(),
  AI_SECONDARY_RPM: z.coerce.number().int().min(1).max(10_000).default(15),
  AI_SECONDARY_RPD: z.coerce.number().int().min(1).max(1_000_000).default(500),
  CLOUDFLARE_AI_ENABLED: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
  CLOUDFLARE_ACCOUNT_ID: z.string().min(1).optional(),
  CLOUDFLARE_API_TOKEN: z.string().min(1).optional(),
  CLOUDFLARE_AI_MODEL: z.string().min(1).default('@cf/ibm-granite/granite-4.0-h-micro'),
  CLOUDFLARE_AI_RPM: z.coerce.number().int().min(1).max(10_000).default(10),
  CLOUDFLARE_AI_RPD: z.coerce.number().int().min(1).max(1_000_000).default(1000),
  // Hard-capped at 10,000 neurons/day (Cloudflare free allocation) so configuration cannot exceed free tier.
  CLOUDFLARE_MAX_NEURONS_PER_DAY: z.coerce.number().int().min(1).max(10_000).default(8500),
  CLOUDFLARE_INPUT_NEURONS_PER_1M: z.coerce.number().positive().max(1_000_000).default(1542),
  CLOUDFLARE_OUTPUT_NEURONS_PER_1M: z.coerce.number().positive().max(1_000_000).default(10_158),
  CLOUDFLARE_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(32).max(1024).default(320),
  CLOUDFLARE_AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(10_000),
  AI_PROVIDER_RPM: z.coerce.number().int().min(1).max(10_000).optional(),
  AI_PROVIDER_RPD: z.coerce.number().int().min(1).max(1_000_000).optional(),
  AI_MODERATION_RPM: z.coerce.number().int().min(1).max(10_000).optional(),
  AI_MODERATION_RPD: z.coerce.number().int().min(1).max(1_000_000).optional(),
  AI_ASK_RPM: z.coerce.number().int().min(1).max(10_000).optional(),
  AI_ASK_RPD: z.coerce.number().int().min(1).max(1_000_000).optional(),
  AI_COMMENTARY_RPM: z.coerce.number().int().min(1).max(10_000).optional(),
  AI_COMMENTARY_RPD: z.coerce.number().int().min(1).max(1_000_000).optional(),
  AI_SUMMARY_RPM: z.coerce.number().int().min(1).max(10_000).optional(),
  AI_SUMMARY_RPD: z.coerce.number().int().min(1).max(1_000_000).optional(),
  AI_COMMENTARY_BATCH_SIZE: z.coerce.number().int().min(1).max(12).default(6),
  AI_COMMENTARY_MAX_BATCH_SIZE: z.coerce.number().int().min(1).max(12).default(12),
  AI_COMMENTARY_BATCH_WAIT_MS: z.coerce.number().int().min(200).max(60_000).default(16_000),
  AI_COMMENTARY_POLL_MS: z.coerce.number().int().min(250).max(30_000).default(1000),
  SIMULATOR_STALL_THRESHOLD_MS: z.coerce.number().int().min(5000).max(120_000).default(15_000),
});

export type AppEnv = z.infer<typeof envSchema>;

/**
 * Parse and validate runtime environment variables.
 * When called with no argument, loads backend/.env first (if it exists) without
 * overriding platform-injected environment variables (Render, CI, shell).
 * GET /api/health continues to work with zero external DB credentials configured.
 */
export function loadEnv(source?: NodeJS.ProcessEnv): AppEnv {
  if (source === undefined) {
    loadLocalEnvFile();
  }
  const normalized: NodeJS.ProcessEnv = { ...(source ?? process.env) };
  if (normalized.DATABASE_URL === '') delete normalized.DATABASE_URL;
  if (normalized.SUPABASE_CA_CERT_PATH === '') delete normalized.SUPABASE_CA_CERT_PATH;
  if (normalized.JWT_SECRET === '') delete normalized.JWT_SECRET;
  if (normalized.DEMO_FAN_EMAIL === '') delete normalized.DEMO_FAN_EMAIL;
  if (normalized.DEMO_FAN_PASSWORD === '') delete normalized.DEMO_FAN_PASSWORD;
  if (normalized.DEMO_FAN_NAME === '') delete normalized.DEMO_FAN_NAME;
  if (normalized.ADMIN_SEED_EMAIL === '') delete normalized.ADMIN_SEED_EMAIL;
  if (normalized.ADMIN_SEED_PASSWORD === '') delete normalized.ADMIN_SEED_PASSWORD;
  if (normalized.ADMIN_SEED_NAME === '') delete normalized.ADMIN_SEED_NAME;
  if (normalized.GEMINI_API_KEY === '') delete normalized.GEMINI_API_KEY;
  if (normalized.GEMINI_MODEL === '') delete normalized.GEMINI_MODEL;
  if (normalized.REDIS_URL === '') delete normalized.REDIS_URL;
  if (normalized.REDIS_KEY_PREFIX === '') delete normalized.REDIS_KEY_PREFIX;
  if (normalized.APP_ORIGIN === '') delete normalized.APP_ORIGIN;
  if (normalized.VAPID_PUBLIC_KEY === '') delete normalized.VAPID_PUBLIC_KEY;
  if (normalized.VAPID_PRIVATE_KEY === '') delete normalized.VAPID_PRIVATE_KEY;
  if (normalized.VAPID_SUBJECT === '') delete normalized.VAPID_SUBJECT;
  if (normalized.AI_SECONDARY_BASE_URL === '') delete normalized.AI_SECONDARY_BASE_URL;
  if (normalized.AI_SECONDARY_API_KEY === '') delete normalized.AI_SECONDARY_API_KEY;
  if (normalized.AI_SECONDARY_MODEL === '') delete normalized.AI_SECONDARY_MODEL;
  if (normalized.CLOUDFLARE_ACCOUNT_ID === '') delete normalized.CLOUDFLARE_ACCOUNT_ID;
  if (normalized.CLOUDFLARE_API_TOKEN === '') delete normalized.CLOUDFLARE_API_TOKEN;
  if (normalized.CLOUDFLARE_AI_MODEL === '') delete normalized.CLOUDFLARE_AI_MODEL;

  const result = envSchema.safeParse(normalized);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return result.data;
}
