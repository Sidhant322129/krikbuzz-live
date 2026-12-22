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

describe('useMatchStream strictly contiguous gap recovery', () => {
  it('stops cursor at 103 when REST initially returns only 103, then drains 104 and 105 on retry', async () => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);

    let callCount = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      callCount += 1;
      if (callCount === 1) {
        // Incomplete backfill: returns ONLY 103 (104 is still missing!)
        return new Response(JSON.stringify({ balls: [makeMsg(103, true)] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // Retry backfill: returns 104
      return new Response(JSON.stringify({ balls: [makeMsg(104, true)] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const { result } = renderHook(() => useMatchStream('demo', 100));
    const ws = MockWebSocket.instances[0]!;
    expect(ws.url).toContain('since=100');

    act(() => {
      ws.emit('open');
      ws.emit('message', { data: JSON.stringify(makeMsg(101)) });
      ws.emit('message', { data: JSON.stringify(makeMsg(101)) }); // duplicate ignored
      ws.emit('message', { data: JSON.stringify(makeMsg(99)) }); // out-of-order ignored
      ws.emit('message', { data: JSON.stringify(makeMsg(102)) });
      ws.emit('message', { data: JSON.stringify(makeMsg(105)) }); // gap! buffers 105
    });

    // After first incomplete backfill: cursor MUST stop at 103 (NOT jump to 105!)
    await waitFor(() => {
      expect(result.current.lastSeq).toBe(103);
    });
    expect(result.current.status).toBe('CATCHING_UP');

    // After retry returns 104: cursor drains 104 AND buffered 105 -> LIVE at 105
    await waitFor(
      () => {
        expect(result.current.lastSeq).toBe(105);
      },
      { timeout: 2000 },
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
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
