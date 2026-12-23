import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { MatchUiProvider } from '../context/MatchUiContext';
import { LiveMatchPreview } from './LiveMatchPreview';

let mockStreamState = {
  status: 'LIVE' as const,
  lastSeq: 10,
  reconnectCount: 0,
  reconnectEpisode: null,
  balls: [] as unknown[],
  latestBall: null as Record<string, unknown> | null,
  lastPredictionLocked: null,
  lastOverSettled: null,
  lastLeaderboardUpdate: null,
  lastChatMessage: null,
  lastCommentaryReady: null,
  lastSummaryReady: null,
  error: null,
};

vi.mock('../hooks/useMatchStream', () => ({
  useMatchStream: () => mockStreamState,
}));

function makeScorecard(lastSeq: number, runs: number, batterRuns: number, batterName = 'V. Kohli') {
  return {
    matchId: 'demo',
    cycleId: 'cycle-1',
    title: 'Mumbai Mariners vs Bengaluru Blaze (Simulated Demo)',
    status: 'live',
    inningsNumber: 1,
    totalRuns: runs,
    wickets: 1,
    legalBalls: 12,
    overs: '2.0',
    runRate: runs / 2,
    lastSeq,
    recentBalls: [
      {
        seq: lastSeq,
        batterRuns: 1,
        extraRuns: 0,
        extraType: 'none',
        totalRuns: 1,
        isWicket: false,
      },
    ],
    innings: [
      {
        inningsNumber: 1,
        status: 'live',
        battingTeam: {
          id: 't1',
          shortCode: 'BLR',
          name: 'Bengaluru Blaze',
          primaryColor: '#ef4444',
        },
        bowlingTeam: {
          id: 't2',
          shortCode: 'MUM',
          name: 'Mumbai Mariners',
          primaryColor: '#10b981',
        },
        totalRuns: runs,
        wickets: 1,
        legalBalls: 12,
        overs: '2.0',
        runRate: runs / 2,
        targetRuns: null,
        extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
        batting: [
          {
            playerId: 'b1',
            name: batterName,
            role: 'batter',
            runs: batterRuns,
            ballsFaced: 8,
            fours: 1,
            sixes: 0,
            strikeRate: (batterRuns / 8) * 100,
            status: 'batting',
            dismissalText: 'batting',
          },
        ],
        yetToBat: [],
        bowling: [
          {
            playerId: 'bw1',
            name: 'J. Bumrah',
            role: 'bowler',
            legalBalls: 12,
            overs: '2.0',
            maidens: 0,
            runsConceded: runs,
            wickets: 1,
            economy: runs / 2,
            wides: 0,
            noBalls: 0,
          },
        ],
        fallOfWickets: [],
        partnerships: [],
        overSummaries: [],
        reconciliation: {
          batterRuns: runs,
          extrasTotal: 0,
          computedTotal: runs,
          matchesTotal: true,
        },
      },
    ],
  };
}

function renderPreview() {
  return render(
    <AuthProvider>
      <MatchUiProvider>
        <BrowserRouter>
          <LiveMatchPreview matchId="demo" />
        </BrowserRouter>
      </MatchUiProvider>
    </AuthProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LiveMatchPreview throttled scorecard reconciliation (Part A #2)', () => {
  it('reconciles scorecard on new seq without aborting in-flight request on rapid balls', async () => {
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 10,
      latestBall: null,
    };

    let scorecardCalls = 0;
    let resolveInFlight: ((r: Response) => void) | null = null;
    let abortedInFlight = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.includes('/scorecard')) {
        scorecardCalls += 1;
        if (scorecardCalls === 1) {
          return Promise.resolve(
            new Response(JSON.stringify(makeScorecard(10, 20, 12)), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        return new Promise<Response>((resolve) => {
          resolveInFlight = resolve;
          init?.signal?.addEventListener('abort', () => {
            abortedInFlight = true;
          });
        });
      }
      if (url.includes('/commentary')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ matchId: 'demo', cycleId: 'cycle-1', items: [], nextBeforeSeq: null }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        );
      }
      if (url.includes('/leaderboard')) {
        return Promise.resolve(
          new Response(JSON.stringify({ matchId: 'demo', cycleNumber: 1, leaderboard: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url.includes('/chat')) {
        return Promise.resolve(
          new Response(JSON.stringify({ messages: [], nextCursor: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url.includes('/summaries')) {
        return Promise.resolve(
          new Response(JSON.stringify({ summaries: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ enabled: false, publicKey: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    const { rerender } = renderPreview();

    await waitFor(() => {
      expect(screen.getByLabelText('20/1')).toBeInTheDocument();
    });

    // Rapid ball 11 starts in-flight scorecard reconciliation.
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 11,
      latestBall: {
        type: 'ball',
        matchId: 'demo',
        seq: 11,
        cycleId: 'cycle-1',
        inningsNumber: 1,
        overNumber: 2,
        legalBallCount: 1,
        isWicket: false,
        score: { inningsNumber: 1, totalRuns: 21, wickets: 1, overs: '2.1', runRate: 9.7 },
      },
    };
    rerender(
      <AuthProvider>
        <MatchUiProvider>
          <BrowserRouter>
            <LiveMatchPreview matchId="demo" />
          </BrowserRouter>
        </MatchUiProvider>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(scorecardCalls).toBe(2);
    });

    // Rapid ball 12 arrives while ball 11 fetch is STILL in flight: must NOT abort ball 11 fetch.
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 12,
      latestBall: {
        ...mockStreamState.latestBall,
        seq: 12,
        legalBallCount: 2,
        score: { inningsNumber: 1, totalRuns: 25, wickets: 1, overs: '2.2', runRate: 10.7 },
      },
    };
    rerender(
      <AuthProvider>
        <MatchUiProvider>
          <BrowserRouter>
            <LiveMatchPreview matchId="demo" />
          </BrowserRouter>
        </MatchUiProvider>
      </AuthProvider>,
    );

    expect(abortedInFlight).toBe(false);
    expect(scorecardCalls).toBe(2);

    // Resolve the in-flight request and confirm batter figures update.
    await act(async () => {
      resolveInFlight?.(
        new Response(JSON.stringify(makeScorecard(12, 25, 17)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getAllByText('17').length).toBeGreaterThanOrEqual(2);
    });
  });
});
