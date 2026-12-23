import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { CommentaryItem, CommentaryListResponse } from '@krikbuzz/shared';
import { AiCommentaryFeed } from './AiCommentaryFeed';

function makeItem(overrides: Partial<CommentaryItem> = {}): CommentaryItem {
  return {
    seq: 100,
    matchId: 'demo',
    cycleId: 'cycle-1',
    inningsNumber: 1,
    overNumber: 4,
    legalBallCount: 2,
    totalRuns: 1,
    isWicket: false,
    boundaryType: 'none',
    text: 'Worked away for a single.',
    source: 'fallback',
    status: 'fallback',
    modelName: null,
    bowledAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeResponse(cycleId: string | null, items: CommentaryItem[]): Response {
  const body: CommentaryListResponse = {
    matchId: 'demo',
    cycleId,
    items,
    nextBeforeSeq: null,
  };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AiCommentaryFeed live updates & cycle isolation (Part A #1)', () => {
  it('refetches when commentary_ready arrives for an unseen seq, deduplicates by cycleId:seq, and orders newest first', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makeResponse('cycle-1', [makeItem({ seq: 100, text: 'Ball 100.' })]))
      .mockResolvedValueOnce(
        makeResponse('cycle-1', [
          makeItem({
            seq: 101,
            legalBallCount: 3,
            text: 'Ball 101 smashed for four!',
            boundaryType: 'four',
            totalRuns: 4,
          }),
          makeItem({ seq: 100, text: 'Ball 100.' }),
        ]),
      );

    const { rerender } = render(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={null}
        latestSeq={100}
        currentCycleId="cycle-1"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Ball 100.')).toBeInTheDocument();
    });

    // Advance stream seq past throttle window by simulating an unseen commentary_ready message.
    rerender(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={{
          type: 'commentary_ready',
          matchId: 'demo',
          cycleId: 'cycle-1',
          seq: 101,
          text: 'Ball 101 smashed for four!',
          source: 'ai',
        }}
        latestSeq={101}
        currentCycleId="cycle-1"
      />,
    );

    await waitFor(
      () => {
        expect(screen.getByText('Ball 101 smashed for four!')).toBeInTheDocument();
      },
      { timeout: 2500 },
    );

    // Deduplicated: Ball 100 appears exactly once.
    expect(screen.getAllByText('Ball 100.')).toHaveLength(1);
    // Newest first order.
    const ball101 = screen.getByText('Ball 101 smashed for four!');
    const ball100 = screen.getByText('Ball 100.');
    expect(
      ball101.compareDocumentPosition(ball100) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('resets commentary items cleanly when the cycle changes', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeResponse('cycle-1', [
          makeItem({ seq: 500, cycleId: 'cycle-1', text: 'Old cycle ball.' }),
        ]),
      )
      .mockResolvedValueOnce(
        makeResponse('cycle-2', [
          makeItem({
            seq: 1,
            cycleId: 'cycle-2',
            overNumber: 0,
            legalBallCount: 1,
            text: 'Fresh cycle opening ball.',
          }),
        ]),
      );

    const { rerender } = render(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={null}
        latestSeq={500}
        currentCycleId="cycle-1"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Old cycle ball.')).toBeInTheDocument();
    });

    rerender(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={null}
        latestSeq={1}
        currentCycleId="cycle-2"
      />,
    );

    await waitFor(
      () => {
        expect(screen.getByText('Fresh cycle opening ball.')).toBeInTheDocument();
      },
      { timeout: 2500 },
    );
    expect(screen.queryByText('Old cycle ball.')).not.toBeInTheDocument();
  });

  it('updates an existing commentary row in-place on commentary_ready without issuing an extra fetch', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeResponse('cycle-1', [
          makeItem({ seq: 100, text: 'Fallback commentary.', source: 'fallback' }),
        ]),
      );

    const { rerender } = render(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={null}
        latestSeq={100}
        currentCycleId="cycle-1"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Fallback commentary.')).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Upgrade the already-loaded seq 100 to AI text: must update in-place with NO extra fetch.
    rerender(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={{
          type: 'commentary_ready',
          matchId: 'demo',
          cycleId: 'cycle-1',
          seq: 100,
          text: 'Crisp AI upgraded commentary!',
          source: 'ai',
        }}
        latestSeq={100}
        currentCycleId="cycle-1"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Crisp AI upgraded commentary!')).toBeInTheDocument();
    });
    expect(screen.queryByText('Fallback commentary.')).not.toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
