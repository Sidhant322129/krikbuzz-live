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
    cycleNumber: 1,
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

  it('fetches the latest scorecard state with a trailing request after a burst while in-flight', async () => {
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 10,
      latestBall: null,
    };

    let scorecardCalls = 0;
    let resolveSecond: ((r: Response) => void) | null = null;
    let resolveThird: ((r: Response) => void) | null = null;
    let inFlight = 0;
    let maxInFlight = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.includes('/scorecard')) {
        scorecardCalls += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        if (scorecardCalls === 1) {
          inFlight -= 1;
          return Promise.resolve(
            new Response(JSON.stringify(makeScorecard(10, 20, 12)), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        if (scorecardCalls === 2) {
          return new Promise<Response>((resolve) => {
            resolveSecond = (res) => {
              inFlight -= 1;
              resolve(res);
            };
          });
        }
        return new Promise<Response>((resolve) => {
          resolveThird = (res) => {
            inFlight -= 1;
            resolve(res);
          };
        });
      }
      if (url.includes('/commentary')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ matchId: 'demo', cycleId: 'cycle-1', items: [], nextBeforeSeq: null }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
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

    // Ball 11 starts request #2.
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

    // Burst: balls 12 and 13 arrive while request #2 is still in flight.
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 13,
      latestBall: {
        ...mockStreamState.latestBall,
        seq: 13,
        legalBallCount: 3,
        score: { inningsNumber: 1, totalRuns: 29, wickets: 1, overs: '2.3', runRate: 11.6 },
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

    // Never more than 1 request in flight.
    expect(scorecardCalls).toBe(2);
    expect(maxInFlight).toBe(1);

    // Request #2 resolves with older snapshot (seq 11); trailing request #3 must fire.
    await act(async () => {
      resolveSecond?.(
        new Response(JSON.stringify(makeScorecard(11, 21, 13)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    await waitFor(
      () => {
        expect(scorecardCalls).toBe(3);
      },
      { timeout: 2500 },
    );
    expect(maxInFlight).toBe(1);

    // Trailing request #3 resolves with latest burst state (seq 13, batter runs 21).
    await act(async () => {
      resolveThird?.(
        new Response(JSON.stringify(makeScorecard(13, 29, 21)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getAllByText('21').length).toBeGreaterThanOrEqual(2);
    });
  });

  it('triggers a trailing fetch when an in-flight response belongs to the previous cycle', async () => {
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 50,
      latestBall: null,
    };

    let scorecardCalls = 0;
    let resolveSecond: ((r: Response) => void) | null = null;
    let resolveThird: ((r: Response) => void) | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.includes('/scorecard')) {
        scorecardCalls += 1;
        if (scorecardCalls === 1) {
          return Promise.resolve(
            new Response(JSON.stringify(makeScorecard(50, 90, 40)), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        if (scorecardCalls === 2) {
          return new Promise<Response>((resolve) => {
            resolveSecond = resolve;
          });
        }
        return new Promise<Response>((resolve) => {
          resolveThird = resolve;
        });
      }
      if (url.includes('/commentary')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ matchId: 'demo', cycleId: 'cycle-1', items: [], nextBeforeSeq: null }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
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
      expect(screen.getByLabelText('90/1')).toBeInTheDocument();
    });

    // Ball 51 starts request #2 in cycle-1.
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 51,
      latestBall: {
        type: 'ball',
        matchId: 'demo',
        seq: 51,
        cycleId: 'cycle-1',
        inningsNumber: 1,
        overNumber: 8,
        legalBallCount: 1,
        isWicket: false,
        score: { inningsNumber: 1, totalRuns: 91, wickets: 1, overs: '8.1', runRate: 11.1 },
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

    // Cycle rollover arrives with lower seq 1 in cycle-2 while cycle-1 fetch is in flight.
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 1,
      latestBall: {
        ...mockStreamState.latestBall,
        seq: 1,
        cycleId: 'cycle-2',
        overNumber: 0,
        legalBallCount: 1,
        score: { inningsNumber: 1, totalRuns: 4, wickets: 0, overs: '0.1', runRate: 24 },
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

    // Request #2 returns stale cycle-1 data; trailing request #3 MUST fire for cycle-2.
    await act(async () => {
      resolveSecond?.(
        new Response(JSON.stringify(makeScorecard(51, 91, 41)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    await waitFor(
      () => {
        expect(scorecardCalls).toBe(3);
      },
      { timeout: 2500 },
    );

    await act(async () => {
      resolveThird?.(
        new Response(
          JSON.stringify({
            ...makeScorecard(1, 4, 4),
            cycleId: 'cycle-2',
            cycleNumber: 2,
            wickets: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    await waitFor(() => {
      expect(screen.getByLabelText('4/0')).toBeInTheDocument();
    });
  });

  it('never pairs a previous cycle WebSocket score with a rolled-over snapshot at the same seq', async () => {
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 50,
      latestBall: {
        type: 'ball',
        matchId: 'demo',
        seq: 50,
        cycleId: 'cycle-1',
        inningsNumber: 2,
        overNumber: 12,
        legalBallCount: 6,
        isWicket: false,
        score: { inningsNumber: 2, totalRuns: 170, wickets: 4, overs: '13.0', runRate: 13.08 },
      },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.includes('/scorecard')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ...makeScorecard(50, 0, 0),
              cycleId: 'cycle-2',
              wickets: 0,
              overs: '0.0',
              legalBalls: 0,
              innings: [
                {
                  ...makeScorecard(50, 0, 0).innings[0]!,
                  status: 'live',
                  totalRuns: 0,
                  wickets: 0,
                  legalBalls: 0,
                  overs: '0.0',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/commentary')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ matchId: 'demo', cycleId: 'cycle-2', items: [], nextBeforeSeq: null }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/leaderboard')) {
        return Promise.resolve(
          new Response(JSON.stringify({ matchId: 'demo', cycleNumber: 2, leaderboard: [] }), {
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

    renderPreview();

    await waitFor(() => {
      expect(screen.getByLabelText('0/0')).toBeInTheDocument();
    });
    expect(screen.queryByLabelText('170/4')).not.toBeInTheDocument();
  });

  it('shows Updating crease instead of stale batter while stream leads snapshot, and retries when older response does not satisfy pending seq', async () => {
    mockStreamState = { ...mockStreamState, lastSeq: 10, latestBall: null };
    let scorecardCalls = 0;
    let resolveSecond: ((r: Response) => void) | null = null;
    let resolveThird: ((r: Response) => void) | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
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
        if (scorecardCalls === 2) {
          return new Promise<Response>((res) => {
            resolveSecond = res;
          });
        }
        return new Promise<Response>((res) => {
          resolveThird = res;
        });
      }
      if (url.includes('/commentary')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ matchId: 'demo', cycleId: 'cycle-1', items: [], nextBeforeSeq: null }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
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
    await waitFor(() => expect(screen.getByLabelText('20/1')).toBeInTheDocument());

    // Stream advances to seq 12 wicket -> score shows 20/2 immediately, crease shows Updating crease
    mockStreamState = {
      ...mockStreamState,
      lastSeq: 12,
      latestBall: {
        type: 'ball',
        matchId: 'demo',
        seq: 12,
        cycleId: 'cycle-1',
        inningsNumber: 1,
        overNumber: 1,
        legalBallCount: 5,
        isWicket: true,
        score: {
          inningsNumber: 1,
          totalRuns: 20,
          wickets: 2,
          legalBalls: 11,
          overs: '1.5',
          runRate: 10.91,
        },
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
      expect(screen.getByLabelText('20/2')).toBeInTheDocument();
      expect(screen.getByText(/Updating crease/i)).toBeInTheDocument();
    });
    expect(scorecardCalls).toBe(2);

    // Delayed response #2 returns ONLY seq 11 (< pending seq 12) -> MUST NOT clear pending refresh!
    await act(async () => {
      resolveSecond?.(
        new Response(JSON.stringify(makeScorecard(11, 20, 12)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    await waitFor(() => expect(scorecardCalls).toBe(3), { timeout: 2500 });

    await act(async () => {
      resolveThird?.(
        new Response(JSON.stringify({ ...makeScorecard(12, 20, 12), wickets: 2 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    await waitFor(() => expect(screen.queryByText(/Updating crease/i)).not.toBeInTheDocument());
  });
});
