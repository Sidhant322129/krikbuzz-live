import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

describe('AiCommentaryFeed targeted sequence lookup (Phase 1)', () => {
  it('expands a collapsed over, bypasses active filter, highlights, and focuses the requested seq', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeResponse('cycle-1', [
        makeItem({
          seq: 101,
          overNumber: 4,
          legalBallCount: 3,
          totalRuns: 6,
          boundaryType: 'six',
          text: 'Launched over long-on!',
        }),
        makeItem({
          seq: 100,
          overNumber: 4,
          legalBallCount: 2,
          totalRuns: 1,
          isWicket: false,
          boundaryType: 'none',
          text: 'Quiet single to mid-on.',
        }),
      ]),
    );

    const user = userEvent.setup();
    render(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={null}
        latestSeq={101}
        currentCycleId="cycle-1"
        fullPage
        externalFilter="wickets"
        targetSeq={100}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Quiet single to mid-on.')).toBeInTheDocument();
    });
    expect(screen.getByText(/delivery #100 · shown outside active filter/i)).toBeInTheDocument();
    const row = document.getElementById('delivery-seq-100');
    expect(row).toHaveAttribute('data-delivery-seq', '100');

    // Collapse Over 5 header: targeted delivery #100 remains visible/expanded.
    const overHeader = screen.getByRole('button', { name: /innings 1 · over 5/i });
    await user.click(overHeader);
    expect(screen.getByText('Quiet single to mid-on.')).toBeInTheDocument();
    expect(screen.queryByText('Launched over long-on!')).not.toBeInTheDocument();
  });

  it('performs one bounded lookup for an older in-cycle delivery not in initial page', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeResponse('cycle-1', [makeItem({ seq: 100, text: 'Latest delivery 100.' })]),
      )
      .mockResolvedValueOnce(
        makeResponse('cycle-1', [
          makeItem({ seq: 42, overNumber: 1, legalBallCount: 6, text: 'Earlier delivery 42.' }),
        ]),
      );

    render(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={null}
        latestSeq={100}
        currentCycleId="cycle-1"
        fullPage
        targetSeq={42}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Earlier delivery 42.')).toBeInTheDocument();
    });
    expect(screen.getByText(/selected delivery #42/i)).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[1]?.[0])).toContain('commentary?limit=1&beforeSeq=43');
  });

  it('shows an honest unavailable notice and never displays another delivery when seq belongs to an earlier cycle', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeResponse('cycle-2', [makeItem({ seq: 50, cycleId: 'cycle-2', text: 'Current ball.' })]),
      )
      .mockResolvedValueOnce(
        // Server returns a different seq (41) because 42 is not in cycle-2.
        makeResponse('cycle-2', [
          makeItem({ seq: 41, cycleId: 'cycle-2', text: 'Wrong delivery 41.' }),
        ]),
      );

    const onClear = vi.fn();
    render(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={null}
        latestSeq={50}
        currentCycleId="cycle-2"
        fullPage
        targetSeq={42}
        onClearTargetSeq={onClear}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /delivery #42 is unavailable in the current match cycle/i,
      );
    });
    expect(screen.queryByText('Wrong delivery 41.')).not.toBeInTheDocument();
  });

  it('strips duplicated leading over.ball prefix from legacy fallback rows without altering AI text', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeResponse('cycle-1', [
        makeItem({
          seq: 101,
          overNumber: 4,
          legalBallCount: 3,
          source: 'fallback',
          status: 'fallback',
          text: '4.3: FOUR! Virat Kohli finds the boundary off Mitchell Starc.',
        }),
        makeItem({
          seq: 100,
          overNumber: 4,
          legalBallCount: 2,
          source: 'ai',
          status: 'generated',
          text: 'Kohli drives cleanly through the line.',
        }),
      ]),
    );

    render(
      <AiCommentaryFeed
        matchId="demo"
        reconnectCount={0}
        lastCommentaryReady={null}
        latestSeq={101}
        currentCycleId="cycle-1"
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText('FOUR! Virat Kohli finds the boundary off Mitchell Starc.'),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/^4\.3:/)).not.toBeInTheDocument();
    expect(screen.getByText('Kohli drives cleanly through the line.')).toBeInTheDocument();
  });
});
