import { describe, expect, it } from 'vitest';
import { apiErrorResponseSchema, healthResponseSchema, isHealthResponse } from './api.js';

describe('@krikbuzz/shared Zod v4 contract regression tests', () => {
  it('accepts exact { status: "ok" } payload', () => {
    expect(isHealthResponse({ status: 'ok' })).toBe(true);
    expect(healthResponseSchema.parse({ status: 'ok' })).toEqual({ status: 'ok' });
  });

  it('rejects missing status, wrong status, and non-object inputs', () => {
    expect(isHealthResponse({})).toBe(false);
    expect(isHealthResponse({ status: 'degraded' })).toBe(false);
    expect(isHealthResponse({ status: 200 })).toBe(false);
    expect(isHealthResponse(null)).toBe(false);
    expect(isHealthResponse('ok')).toBe(false);
    expect(isHealthResponse(['ok'])).toBe(false);
  });

  it('rejects unexpected extra properties on health response', () => {
    const result = healthResponseSchema.safeParse({ status: 'ok', extra: true });
    expect(result.success).toBe(false);
    expect(isHealthResponse({ status: 'ok', uptime: 123 })).toBe(false);
  });

  it('validates structured API error responses', () => {
    expect(
      apiErrorResponseSchema.safeParse({ error: 'Not found', requestId: 'req-1' }).success,
    ).toBe(true);
    expect(apiErrorResponseSchema.safeParse({ message: 'missing error field' }).success).toBe(
      false,
    );
  });
});
