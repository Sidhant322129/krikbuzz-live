import { describe, expect, it, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { BallWsMessage } from '@krikbuzz/shared';
import { useCricketEventController } from './useCricketEventController';

function makeBall(overrides: Partial<BallWsMessage> = {}): BallWsMessage {
  return {
    type: 'ball',
    matchId: 'demo',
    seq: 101,
    cycleId: 'cycle-1',
    inningsNumber: 1,
    overNumber: 2,
    deliveryIndex: 3,
    legalBallCount: 3,
    strikerId: 'p1',
    nonStrikerId: 'p2',
    bowlerId: 'b1',
    batterRuns: 0,
    extraRuns: 0,
    extraType: 'none',
    secondaryExtraType: 'none',
    secondaryExtraRuns: 0,
    totalRuns: 0,
    isLegalDelivery: true,
    isWicket: false,
    wicketType: null,
    dismissedPlayerId: null,
    boundaryType: 'none',
    freeHitDelivery: false,
    replayed: false,
    bowledAt: new Date().toISOString(),
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('useCricketEventController', () => {
  it('ignores historical baseline deliveries and replayed deliveries', () => {
    const { result, rerender } = renderHook(
      ({ ball }) =>
        useCricketEventController({
          matchId: 'demo',
          latestBall: ball,
          enabled: true,
          baselineSeq: 100,
        }),
      { initialProps: { ball: makeBall({ seq: 100, batterRuns: 6, boundaryType: 'six' }) } },
    );

    expect(result.current.activeEvent).toBeNull();

    rerender({
      ball: makeBall({ seq: 101, batterRuns: 4, boundaryType: 'four', replayed: true }),
    });
    expect(result.current.activeEvent).toBeNull();
  });

  it('triggers and auto-clears FOUR, SIX, and WICKET celebrations without stacking', () => {
    vi.useFakeTimers();

    const { result, rerender } = renderHook(
      ({ ball }) =>
        useCricketEventController({
          matchId: 'demo',
          latestBall: ball,
          enabled: true,
          baselineSeq: 100,
        }),
      { initialProps: { ball: null as BallWsMessage | null } },
    );

    rerender({ ball: makeBall({ seq: 101, batterRuns: 4, totalRuns: 4, boundaryType: 'four' }) });
    expect(result.current.activeEvent?.kind).toBe('four');

    // Newer SIX supersedes FOUR cleanly
    rerender({ ball: makeBall({ seq: 102, batterRuns: 6, totalRuns: 6, boundaryType: 'six' }) });
    expect(result.current.activeEvent?.kind).toBe('six');

    // Deduplicates repeated same seq
    act(() => {
      vi.advanceTimersByTime(3200);
    });
    expect(result.current.activeEvent).toBeNull();

    rerender({ ball: makeBall({ seq: 102, batterRuns: 6, totalRuns: 6, boundaryType: 'six' }) });
    expect(result.current.activeEvent).toBeNull();

    // Wicket triggers animated wicket event
    rerender({ ball: makeBall({ seq: 103, isWicket: true, wicketType: 'bowled' }) });
    expect(result.current.activeEvent?.kind).toBe('wicket');
    expect(result.current.activeEvent?.subline).toContain('BOWLED');
  });

  it('suppresses celebrations when disabled or low-data mode is active', () => {
    const { result } = renderHook(() =>
      useCricketEventController({
        matchId: 'demo',
        latestBall: makeBall({ seq: 105, batterRuns: 6, totalRuns: 6, boundaryType: 'six' }),
        enabled: false,
        baselineSeq: 100,
      }),
    );

    expect(result.current.activeEvent).toBeNull();
  });
});
