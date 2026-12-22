import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../utils/logger.js';

describe('Structured logger redaction', () => {
  it('recursively redacts sensitive keys without mutating input metadata', () => {
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const logger = createLogger('info');

    const meta = {
      requestId: 'req-123',
      authorization: 'Bearer secret-jwt',
      nested: {
        password: 'plain-password',
        database_url: 'postgresql://user:pass@host/db',
        apiKey: 'secret-api-key',
        safeField: 'keep-me',
      },
      items: [{ token: 'inner-token', label: 'ok' }],
    };

    logger.info('test event', meta);

    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0]?.[0] ?? '');
    const parsed = JSON.parse(line) as Record<string, unknown>;

    expect(parsed.requestId).toBe('req-123');
    expect(parsed.authorization).toBe('[REDACTED]');
    expect(line).not.toContain('secret-jwt');
    expect(line).not.toContain('plain-password');
    expect(line).not.toContain('postgresql://user:pass@host/db');
    expect(line).not.toContain('secret-api-key');
    expect(line).not.toContain('inner-token');
    expect(line).toContain('keep-me');

    // Original object stays untouched
    expect(meta.authorization).toBe('Bearer secret-jwt');
    spy.mockRestore();
  });
});
