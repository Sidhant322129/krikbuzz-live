import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadEnv, loadLocalEnvFile, resolveBackendPath } from '../config/env.js';

describe('loadEnv Zod v4 validation', () => {
  it('applies safe defaults with no external credentials required', () => {
    const env = loadEnv({});
    expect(env).toEqual({
      NODE_ENV: 'development',
      PORT: 3001,
      HOST: '0.0.0.0',
      LOG_LEVEL: 'info',
      PG_POOL_MAX: 5,
      PG_CONNECTION_TIMEOUT_MS: 5000,
      PG_IDLE_TIMEOUT_MS: 30_000,
      JWT_EXPIRES_IN: '24h',
      JWT_ISSUER: 'krikbuzz-live',
      JWT_AUDIENCE: 'krikbuzz-live-api',
      BCRYPT_SALT_ROUNDS: 10,
      SIMULATOR_ENABLED: true,
      SIMULATOR_INTERVAL_MS: 2500,
      SIMULATOR_STALL_THRESHOLD_MS: 15_000,
      DEMO_MATCH_ID: 'demo',
      REDIS_KEY_PREFIX: 'krikbuzz:',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      AI_ENABLED: true,
      AI_REQUEST_TIMEOUT_MS: 5000,
      AI_MAX_RETRIES: 2,
      AI_ROUTING_MODE: 'primary_only',
      AI_SECONDARY_ENABLED: false,
      AI_SECONDARY_PROVIDER_NAME: 'openai_compatible',
      AI_SECONDARY_RPM: 15,
      AI_SECONDARY_RPD: 500,
      CLOUDFLARE_AI_ENABLED: false,
      CLOUDFLARE_AI_MODEL: '@cf/ibm-granite/granite-4.0-h-micro',
      CLOUDFLARE_AI_RPM: 10,
      CLOUDFLARE_AI_RPD: 1000,
      CLOUDFLARE_MAX_NEURONS_PER_DAY: 8500,
      CLOUDFLARE_INPUT_NEURONS_PER_1M: 1542,
      CLOUDFLARE_OUTPUT_NEURONS_PER_1M: 10_158,
      CLOUDFLARE_MAX_OUTPUT_TOKENS: 320,
      CLOUDFLARE_AI_TIMEOUT_MS: 10_000,
      AI_COMMENTARY_BATCH_SIZE: 6,
      AI_COMMENTARY_MAX_BATCH_SIZE: 12,
      AI_COMMENTARY_BATCH_WAIT_MS: 16_000,
      AI_COMMENTARY_POLL_MS: 1000,
    });
  });

  it('loads a local .env file without overriding pre-existing process.env values', () => {
    const tmpEnv = path.join(os.tmpdir(), `krikbuzz-test-${Date.now()}.env`);
    fs.writeFileSync(tmpEnv, 'KRIKBUZZ_TEST_A=from_file\nKRIKBUZZ_TEST_B=from_file\n');
    const prevA = process.env.KRIKBUZZ_TEST_A;
    const prevB = process.env.KRIKBUZZ_TEST_B;
    process.env.KRIKBUZZ_TEST_A = 'from_platform';
    delete process.env.KRIKBUZZ_TEST_B;

    try {
      expect(loadLocalEnvFile(tmpEnv)).toBe(true);
      expect(process.env.KRIKBUZZ_TEST_A).toBe('from_platform');
      expect(process.env.KRIKBUZZ_TEST_B).toBe('from_file');
      expect(loadLocalEnvFile(path.join(os.tmpdir(), 'does-not-exist-krikbuzz.env'))).toBe(false);
    } finally {
      if (prevA === undefined) delete process.env.KRIKBUZZ_TEST_A;
      else process.env.KRIKBUZZ_TEST_A = prevA;
      if (prevB === undefined) delete process.env.KRIKBUZZ_TEST_B;
      else process.env.KRIKBUZZ_TEST_B = prevB;
      fs.unlinkSync(tmpEnv);
    }
  });

  it('resolves relative paths against backend/ root regardless of cwd', () => {
    const resolved = resolveBackendPath('./certs/prod-ca-2021.crt');
    expect(resolved).toMatch(/backend[\\/]certs[\\/]prod-ca-2021\.crt$/);
  });

  it('coerces valid PORT string and accepts valid overrides', () => {
    const env = loadEnv({
      NODE_ENV: 'production',
      PORT: '8080',
      HOST: '127.0.0.1',
      LOG_LEVEL: 'warn',
    });
    expect(env.PORT).toBe(8080);
    expect(env.NODE_ENV).toBe('production');
    expect(env.HOST).toBe('127.0.0.1');
    expect(env.LOG_LEVEL).toBe('warn');
  });

  it('rejects invalid port values', () => {
    expect(() => loadEnv({ PORT: '0' })).toThrow(/Invalid environment configuration/);
    expect(() => loadEnv({ PORT: '65536' })).toThrow(/Invalid environment configuration/);
    expect(() => loadEnv({ PORT: '-1' })).toThrow(/Invalid environment configuration/);
    expect(() => loadEnv({ PORT: 'abc' })).toThrow(/Invalid environment configuration/);
    expect(() => loadEnv({ PORT: '3001.5' })).toThrow(/Invalid environment configuration/);
  });

  it('rejects invalid NODE_ENV and LOG_LEVEL values', () => {
    expect(() => loadEnv({ NODE_ENV: 'staging' })).toThrow(/Invalid environment configuration/);
    expect(() => loadEnv({ LOG_LEVEL: 'verbose' })).toThrow(/Invalid environment configuration/);
  });

  it('caps CLOUDFLARE_MAX_NEURONS_PER_DAY strictly at the 10,000 free-tier allocation', () => {
    expect(() => loadEnv({ CLOUDFLARE_MAX_NEURONS_PER_DAY: '10001' })).toThrow(
      /Invalid environment configuration/,
    );
    const valid = loadEnv({
      AI_ROUTING_MODE: 'cloudflare_only',
      CLOUDFLARE_MAX_NEURONS_PER_DAY: '8000',
    });
    expect(valid.AI_ROUTING_MODE).toBe('cloudflare_only');
    expect(valid.CLOUDFLARE_MAX_NEURONS_PER_DAY).toBe(8000);
  });
});
