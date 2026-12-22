import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useMatchStream } from './useMatchStream';

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  url: string;
  listeners = new Map<string, Array<(e: unknown) => void>>();
  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }
  addEventListener(type: string, fn: (e: unknown) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }
  removeEventListener() {}
  close() {}
  emit(type: string, payload?: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn(payload);
  }
}

function makeMsg(seq: number, replayed = false) {
  return {
    type: 'ball' as const,
    matchId: 'demo',
    seq,
    cycleId: 'c1',
    inningsNumber: 1,
    overNumber: 16,
    deliveryIndex: ((seq - 1) % 6) + 1,
    legalBallCount: ((seq - 1) % 6) + 1,
    strikerId: 'H1',
    nonStrikerId: 'H2',
    bowlerId: 'A1',
    batterRuns: 1,
    extraRuns: 0,
    extraType: 'none' as const,
    totalRuns: 1,
    isLegalDelivery: true,
    isWicket: false,
    wicketType: null,
    dismissedPlayerId: null,
    bowledAt: new Date().toISOString(),
    replayed,
  };
}

describe('useMatchStream gap recovery & deduplication', () => {
  it('recovers forward gap (101, 102, 105 -> fetch 103, 104) and suppresses duplicates', async () => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          balls: [makeMsg(103, true), makeMsg(104, true)],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const { result } = renderHook(() => useMatchStream('demo', 100));
    const ws = MockWebSocket.instances[0]!;
    expect(ws.url).toContain('since=100');

    act(() => {
      ws.emit('open');
      ws.emit('message', { data: JSON.stringify(makeMsg(101)) });
      ws.emit('message', { data: JSON.stringify(makeMsg(101)) }); // duplicate ignored
      ws.emit('message', { data: JSON.stringify(makeMsg(99)) }); // out-of-order ignored
      ws.emit('message', { data: JSON.stringify(makeMsg(102)) });
      ws.emit('message', { data: JSON.stringify(makeMsg(105)) }); // gap! triggers REST backfill
    });

    await waitFor(() => {
      expect(result.current.lastSeq).toBe(105);
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/matches/demo/balls?since=102',
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(result.current.balls.map((b) => b.seq)).toEqual([105, 104, 103, 102, 101]);
    expect(result.current.status).toBe('LIVE');

    vi.unstubAllGlobals();
  });

  it('does not open WebSocket when initialSince is null (waits for snapshot)', () => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);

    renderHook(() => useMatchStream('demo', null));
    expect(MockWebSocket.instances).toHaveLength(0);

    vi.unstubAllGlobals();
  });
});
