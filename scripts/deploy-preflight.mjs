import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function loadEnvMap(filePath) {
  const map = new Map();
  if (!fs.existsSync(filePath)) return map;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const eq = s.indexOf('=');
    if (eq <= 0) continue;
    map.set(
      s.slice(0, eq).trim(),
      s
        .slice(eq + 1)
        .trim()
        .replace(/^["']|["']$/g, ''),
    );
  }
  return map;
}

function getEnv(fileMap, key, fallback = '') {
  if (process.env[key] !== undefined) return process.env[key];
  if (fileMap.has(key)) return fileMap.get(key);
  return fallback;
}

function isLoopbackHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function checkResult(name, status, detail) {
  return { name, status, detail };
}

function resolveCertPath(caCertPath) {
  if (!caCertPath) return '';
  if (path.isAbsolute(caCertPath)) return caCertPath;
  const fromBackend = path.resolve('backend', caCertPath);
  if (fs.existsSync(fromBackend)) return fromBackend;
  return path.resolve(caCertPath);
}

async function runDbReadinessAndMigrations(dbUrl, caCertPath) {
  const pgMod = await import('pg');
  const Pool = pgMod.default?.Pool ?? pgMod.Pool;
  const resolvedCa = resolveCertPath(caCertPath);
  const ssl = resolvedCa
    ? { ca: fs.readFileSync(resolvedCa, 'utf8'), rejectUnauthorized: true }
    : undefined;
  const pool = new Pool({
    connectionString: dbUrl,
    max: 1,
    connectionTimeoutMillis: 8000,
    ...(ssl ? { ssl } : {}),
  });

  try {
    await pool.query('SELECT 1');
    const migDir = path.resolve('backend/src/db/migrations');
    const diskFiles = fs
      .readdirSync(migDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    const proposedFiles = fs.readdirSync(migDir).filter((f) => f.endsWith('.proposed'));

    const migRes = await pool.query(
      'SELECT filename, checksum FROM schema_migrations ORDER BY filename ASC',
    );
    const applied = new Map(migRes.rows.map((r) => [r.filename, r.checksum]));
    const pending = [];
    const checksumMismatches = [];

    for (const file of diskFiles) {
      const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
      const expected = crypto.createHash('sha256').update(sql, 'utf8').digest('hex');
      if (!applied.has(file)) pending.push(file);
      else if (applied.get(file) !== expected) checksumMismatches.push(file);
    }

    const demoRes = await pool.query('SELECT id, last_seq FROM matches WHERE id = $1', ['demo']);
    return {
      ready: true,
      appliedCount: applied.size,
      diskMigrationCount: diskFiles.length,
      pending,
      checksumMismatches,
      unappliedProposedFiles: proposedFiles,
      demoMatchExists: demoRes.rowCount === 1,
      demoLastSeq: demoRes.rows[0] ? Number(demoRes.rows[0].last_seq) : null,
    };
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function main() {
  const strictProd = process.argv.includes('--strict-prod');
  const checkDb = process.argv.includes('--check-db');
  const envFile = loadEnvMap(path.resolve('backend/.env'));
  const checks = [];

  // 1. Runtime & core production configuration
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push(
    checkResult(
      'node_version',
      nodeMajor >= 22 ? 'PASS' : 'FAIL',
      `Node ${process.versions.node} (requires >=22.0.0)`,
    ),
  );

  const nodeEnv = getEnv(envFile, 'NODE_ENV', 'development');
  const host = getEnv(envFile, 'HOST', '0.0.0.0');
  const port = Number(getEnv(envFile, 'PORT', '3000'));
  const demoMatchId = getEnv(envFile, 'DEMO_MATCH_ID', 'demo');
  checks.push(
    checkResult(
      'core_runtime_config',
      Number.isInteger(port) && port > 0 && Boolean(host) && Boolean(demoMatchId)
        ? strictProd && nodeEnv !== 'production'
          ? 'WARN'
          : 'PASS'
        : 'FAIL',
      { nodeEnv, host, port, demoMatchId },
    ),
  );

  // 2. Database URL & TLS CA certificate verification (redacted)
  const dbUrl = getEnv(envFile, 'DATABASE_URL', '');
  const caCertPath = getEnv(envFile, 'SUPABASE_CA_CERT_PATH', '');
  let dbHost = '';
  let dbProtocolValid = false;
  let dbName = '';
  if (dbUrl) {
    try {
      const parsed = new URL(dbUrl);
      dbProtocolValid = parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:';
      dbHost = parsed.hostname;
      dbName = parsed.pathname.replace(/^\//, '');
    } catch {
      dbProtocolValid = false;
    }
  }
  const isRemoteDb = Boolean(dbHost) && !isLoopbackHost(dbHost);
  const resolvedCaPath = resolveCertPath(caCertPath);
  const caExists = Boolean(resolvedCaPath) && fs.existsSync(resolvedCaPath);
  const caValidPem = caExists
    ? fs.readFileSync(resolvedCaPath, 'utf8').includes('-----BEGIN CERTIFICATE-----')
    : false;

  checks.push(
    checkResult('database_config', dbUrl && dbProtocolValid ? 'PASS' : 'FAIL', {
      configured: Boolean(dbUrl),
      protocolValid: dbProtocolValid,
      isRemoteHost: isRemoteDb,
      databaseNamePresent: Boolean(dbName),
    }),
  );

  checks.push(
    checkResult(
      'database_tls_ca',
      isRemoteDb
        ? caValidPem
          ? 'PASS'
          : strictProd
            ? 'FAIL'
            : 'WARN'
        : caCertPath
          ? caValidPem
            ? 'PASS'
            : 'FAIL'
          : 'PASS',
      {
        hasCaCertPath: Boolean(caCertPath),
        fileExists: caExists,
        validPemHeader: caValidPem,
        enforcesRejectUnauthorizedTrue: isRemoteDb ? caValidPem : false,
      },
    ),
  );

  // 3. JWT secret validity (never prints value)
  const jwtSecret = getEnv(envFile, 'JWT_SECRET', '');
  const weakPattern = /(change[-_]?me|placeholder|example|your[-_]?secret|playwright-)/i;
  const jwtOk = jwtSecret.length >= 32 && !weakPattern.test(jwtSecret);
  checks.push(
    checkResult('jwt_secret', jwtOk ? 'PASS' : strictProd ? 'FAIL' : 'WARN', {
      configured: Boolean(jwtSecret),
      length: jwtSecret.length,
      meetsMinLength32: jwtSecret.length >= 32,
      matchesWeakPlaceholder: weakPattern.test(jwtSecret),
    }),
  );

  // 4. Optional Redis configuration
  const redisUrl = getEnv(envFile, 'REDIS_URL', '');
  const redisKeyPrefix = getEnv(envFile, 'REDIS_KEY_PREFIX', 'krikbuzz:');
  let redisValid = true;
  if (redisUrl) {
    try {
      const r = new URL(redisUrl);
      redisValid = r.protocol === 'redis:' || r.protocol === 'rediss:';
    } catch {
      redisValid = false;
    }
  }
  checks.push(
    checkResult('redis_optional', redisValid ? 'PASS' : 'FAIL', {
      configured: Boolean(redisUrl),
      keyPrefix: redisKeyPrefix,
      note: redisUrl
        ? 'Multi-instance Pub/Sub, chat rate limiter, leader lease & AI quota enabled.'
        : 'Single-instance mode (leave unset on single Render instance).',
    }),
  );

  // 5. AI configuration
  const aiEnabled = getEnv(envFile, 'AI_ENABLED', 'true') !== 'false';
  const hasGeminiKey = Boolean(getEnv(envFile, 'GEMINI_API_KEY', ''));
  const geminiModel = getEnv(envFile, 'GEMINI_MODEL', 'gemini-3.5-flash-lite');
  const simIntervalMs = Number(getEnv(envFile, 'SIMULATOR_INTERVAL_MS', '2500'));
  const batchSize = Number(getEnv(envFile, 'AI_COMMENTARY_BATCH_SIZE', '6'));
  const batchWaitMs = Number(getEnv(envFile, 'AI_COMMENTARY_BATCH_WAIT_MS', '16000'));
  const minFullBatchSpanMs = Math.max(0, (batchSize - 1) * simIntervalMs);
  checks.push(
    checkResult(
      'ai_settings',
      aiEnabled && !hasGeminiKey
        ? 'WARN'
        : batchSize > 1 && batchWaitMs < minFullBatchSpanMs
          ? 'WARN'
          : 'PASS',
      {
        aiEnabled,
        hasGeminiKey,
        geminiModel,
        batchSize,
        batchWaitMs,
        minFullBatchSpanMs,
      },
    ),
  );

  // 6. Web Push settings (never prints keys)
  const hasVapidPub = Boolean(getEnv(envFile, 'VAPID_PUBLIC_KEY', ''));
  const hasVapidPriv = Boolean(getEnv(envFile, 'VAPID_PRIVATE_KEY', ''));
  const vapidSubject = getEnv(envFile, 'VAPID_SUBJECT', '');
  const validSubject = /^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$|^https:\/\/[^\s/]+/i.test(vapidSubject);
  const pushInstalled = fs.existsSync(path.resolve('node_modules/web-push/package.json'));
  const pushReady = hasVapidPub && hasVapidPriv && validSubject && pushInstalled;
  checks.push(
    checkResult(
      'push_settings',
      pushReady ? 'PASS' : hasVapidPub && hasVapidPriv && !vapidSubject ? 'WARN' : 'PASS',
      {
        webPushInstalled: pushInstalled,
        hasVapidPublicKey: hasVapidPub,
        hasVapidPrivateKey: hasVapidPriv,
        hasVapidSubject: Boolean(vapidSubject),
        vapidSubjectValidFormat: validSubject,
        publicNotificationsEnabled: pushReady,
        note:
          hasVapidPub && hasVapidPriv && !vapidSubject
            ? 'Keys exist locally; owner must set VAPID_SUBJECT (mailto: or https://) before enabling public notifications.'
            : pushReady
              ? 'Ready for HTTPS push delivery (verify on consenting mobile device).'
              : 'Disabled cleanly.',
      },
    ),
  );

  // 7. Frontend build & Service Worker assets
  const distDir = path.resolve('frontend/dist');
  const requiredShellFiles = ['index.html', 'sw.js', 'manifest.webmanifest', 'sw-assets.json'];
  const missingShell = requiredShellFiles.filter((f) => !fs.existsSync(path.join(distDir, f)));
  let missingListedAssets = [];
  let listedAssetCount = 0;
  if (missingShell.length === 0) {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'sw-assets.json'), 'utf8'));
      const assets = Array.isArray(manifest.assets) ? manifest.assets : [];
      listedAssetCount = assets.length;
      missingListedAssets = assets.filter(
        (u) =>
          typeof u !== 'string' ||
          !u.startsWith('/assets/') ||
          u.includes('..') ||
          !fs.existsSync(path.join(distDir, u.replace(/^\//, ''))),
      );
    } catch {
      missingListedAssets = ['sw-assets.json:invalid_json'];
    }
  }
  checks.push(
    checkResult(
      'frontend_and_sw_assets',
      missingShell.length === 0 && listedAssetCount > 0 && missingListedAssets.length === 0
        ? 'PASS'
        : 'FAIL',
      { missingShell, listedAssetCount, missingListedAssets },
    ),
  );

  // 8. WebSocket single-origin & simulator cadence
  const simEnabled = getEnv(envFile, 'SIMULATOR_ENABLED', 'false') === 'true';
  checks.push(
    checkResult('ws_origin_and_simulator', simIntervalMs >= 500 ? 'PASS' : 'FAIL', {
      wsMode: 'same-origin (/ws served by Express HTTP server)',
      simulatorEnabled: simEnabled,
      simulatorIntervalMs: simIntervalMs,
    }),
  );

  // 9. Optional DB readiness & migration status check (strictly read-only)
  if (!checkDb) {
    checks.push(
      checkResult('database_readiness_and_migrations', 'UNVERIFIED', {
        note: 'Pass --check-db to run read-only SELECT 1 and schema_migrations checksum verification.',
      }),
    );
  } else if (!dbUrl || !dbProtocolValid) {
    checks.push(checkResult('database_readiness_and_migrations', 'FAIL', 'Invalid DATABASE_URL'));
  } else {
    try {
      const effectiveCa =
        isRemoteDb || Boolean(process.env.SUPABASE_CA_CERT_PATH) ? caCertPath : '';
      const dbStatus = await runDbReadinessAndMigrations(dbUrl, effectiveCa);
      const ok =
        dbStatus.ready &&
        dbStatus.pending.length === 0 &&
        dbStatus.checksumMismatches.length === 0 &&
        dbStatus.demoMatchExists;
      checks.push(checkResult('database_readiness_and_migrations', ok ? 'PASS' : 'FAIL', dbStatus));
    } catch (err) {
      checks.push(
        checkResult('database_readiness_and_migrations', 'FAIL', {
          error: err instanceof Error ? err.message : 'Unknown error',
        }),
      );
    }
  }

  const summary = {
    pass: checks.filter((c) => c.status === 'PASS').length,
    warn: checks.filter((c) => c.status === 'WARN').length,
    fail: checks.filter((c) => c.status === 'FAIL').length,
    unverified: checks.filter((c) => c.status === 'UNVERIFIED').length,
  };

  console.log(JSON.stringify({ scope: 'deploy-preflight', strictProd, summary, checks }, null, 2));
  if (summary.fail > 0) {
    process.exitCode = 1;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
