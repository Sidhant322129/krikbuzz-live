import type { AppEnv } from '../config/env.js';

type LogLevel = AppEnv['LOG_LEVEL'];

const LEVEL_RANK: Record<Exclude<LogLevel, 'silent'>, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|password|token|access[-_]?token|refresh[-_]?token|secret|jwt[-_]?secret|api[-_]?key|gemini[-_]?api[-_]?key|ai[-_]?secondary[-_]?api[-_]?key|groq[-_]?api[-_]?key|cloudflare[-_]?api[-_]?token|cloudflare[-_]?account[-_]?id|vapid[-_]?private[-_]?key|database[-_]?url|redis[-_]?url|p256dh|auth|push[-_]?endpoint)$/i;

const REDACTED = '[REDACTED]';

function redactValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }

  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      output[key] = REDACTED;
    } else {
      output[key] = redactValue(entry, seen);
    }
  }
  return output;
}

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export function createLogger(level: LogLevel = 'info'): Logger {
  const shouldLog = (target: Exclude<LogLevel, 'silent'>): boolean => {
    if (level === 'silent') return false;
    return LEVEL_RANK[target] >= LEVEL_RANK[level];
  };

  const write = (
    target: Exclude<LogLevel, 'silent'>,
    message: string,
    meta?: Record<string, unknown>,
  ): void => {
    if (!shouldLog(target)) return;

    const payload: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level: target,
      message,
      ...(meta ? (redactValue(meta) as Record<string, unknown>) : {}),
    };

    const line = `${JSON.stringify(payload)}\n`;
    if (target === 'error' || target === 'warn') {
      process.stderr.write(line);
    } else {
      process.stdout.write(line);
    }
  };

  return {
    debug: (message, meta) => write('debug', message, meta),
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
  };
}
