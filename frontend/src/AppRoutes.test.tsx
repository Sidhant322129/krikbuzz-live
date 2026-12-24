import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App';

let streamMountCount = 0;

vi.mock('./hooks/useMatchStream', () => ({
  useMatchStream: () => {
    streamMountCount += 1;
    return {
      status: 'LIVE' as const,
      lastSeq: 20,
      reconnectCount: 0,
      reconnectEpisode: null,
      balls: [],
      latestBall: null,
      lastPredictionLocked: null,
      lastOverSettled: null,
      lastLeaderboardUpdate: null,
      lastChatMessage: null,
      lastCommentaryReady: null,
      lastSummaryReady: null,
      error: null,
    };
  },
}));

function mockApiFetch() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input);
    if (url.includes('/api/health')) {
      return Promise.resolve(
        new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }
    if (url.includes('/scorecard')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            matchId: 'demo',
            cycleId: 'c1',
            title: 'Mumbai Mariners vs Bengaluru Blaze',
            status: 'live',
            inningsNumber: 1,
            totalRuns: 45,
            wickets: 1,
            legalBalls: 24,
            overs: '4.0',
            runRate: 11.25,
            lastSeq: 20,
            recentBalls: [
              {
                seq: 20,
                batterRuns: 4,
                extraRuns: 0,
                extraType: 'none',
                totalRuns: 4,
                isWicket: false,
              },
            ],
            innings: [
              {
                inningsNumber: 1,
                status: 'live',
                battingTeam: {
                  id: 't1',
                  shortCode: 'MUM',
                  name: 'Mumbai Mariners',
                  primaryColor: '#00875a',
                },
                bowlingTeam: {
                  id: 't2',
                  shortCode: 'BLR',
                  name: 'Bengaluru Blaze',
                  primaryColor: '#ff655d',
                },
                totalRuns: 45,
                wickets: 1,
                legalBalls: 24,
                overs: '4.0',
                runRate: 11.25,
                targetRuns: null,
                extras: { total: 2, wides: 2, noBalls: 0, byes: 0, legByes: 0 },
                batting: [
                  {
                    playerId: 'b1',
                    name: 'R. Sharma',
                    role: 'batter',
                    runs: 30,
                    ballsFaced: 15,
                    fours: 4,
                    sixes: 1,
                    strikeRate: 200,
                    status: 'batting',
                    dismissalText: 'batting',
                  },
                ],
                yetToBat: [],
                bowling: [
                  {
                    playerId: 'bw1',
                    name: 'M. Siraj',
                    role: 'bowler',
                    legalBalls: 12,
                    overs: '2.0',
                    maidens: 0,
                    runsConceded: 20,
                    wickets: 1,
                    economy: 10,
                    wides: 1,
                    noBalls: 0,
                  },
                ],
                fallOfWickets: [],
                partnerships: [],
                overSummaries: [
                  {
                    overNumber: 0,
                    runs: 10,
                    cumulativeRuns: 10,
                    wickets: 0,
                    boundaries: 2,
                    extras: 0,
                    runRate: 10,
                    momentumRuns: 10,
                  },
                  {
                    overNumber: 1,
                    runs: 12,
                    cumulativeRuns: 22,
                    wickets: 1,
                    boundaries: 2,
                    extras: 1,
                    runRate: 11,
                    momentumRuns: 22,
                  },
                ],
                reconciliation: {
                  batterRuns: 43,
                  extrasTotal: 2,
                  computedTotal: 45,
                  matchesTotal: true,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }
    if (url.includes('/commentary')) {
      return Promise.resolve(
        new Response(JSON.stringify({ cycleId: 'c1', items: [], nextBeforeSeq: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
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
}

afterEach(() => {
  vi.restoreAllMocks();
  window.history.pushState({}, '', '/');
  streamMountCount = 0;
});

describe('Multi-page match architecture & persistent stream', () => {
  it('renders dedicated Scorecard, Analytics, Chat, and Ask AI routes and keeps scorecard data', async () => {
    mockApiFetch();
    const user = userEvent.setup();

    render(<App />);
    await waitFor(() => {
      expect(screen.getByLabelText('45/1')).toBeInTheDocument();
    });

    // Overview should NOT render the full-length scorecard table
    expect(screen.queryByRole('heading', { name: 'Full scorecard' })).not.toBeInTheDocument();

    // Navigate to dedicated Scorecard page & open player drawer
    await user.click(screen.getAllByRole('link', { name: /scorecard/i })[0]!);
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 1, name: /full scorecard/i }),
      ).toBeInTheDocument();
    });
    expect(window.location.pathname).toBe('/matches/demo/scorecard');

    await user.click(screen.getAllByRole('button', { name: /R\. Sharma/i })[0]!);
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: /R\. Sharma match figures/i })).toBeInTheDocument();
    });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /R\. Sharma match figures/i }),
      ).not.toBeInTheDocument();
    });

    // Navigate to dedicated Analytics page
    await user.click(screen.getAllByRole('link', { name: /analytics/i })[0]!);
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 1, name: /match analytics/i }),
      ).toBeInTheDocument();
    });
    expect(window.location.pathname).toBe('/matches/demo/analytics');

    // Navigate to dedicated Chat page (must NOT render Ask AI beside Chat)
    await user.click(screen.getAllByRole('link', { name: /^chat$/i })[0]!);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /^fan chat$/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: /ask the match/i })).not.toBeInTheDocument();

    // Navigate to dedicated Ask AI page
    await user.click(screen.getAllByRole('link', { name: /ask ai/i })[0]!);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /ask the match/i })).toBeInTheDocument();
    });

    expect(streamMountCount).toBeGreaterThan(0);
  });

  it('supports direct navigation to unknown routes with 404 page', async () => {
    window.history.pushState({}, '', '/non-existent-route');
    mockApiFetch();

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /page not found/i })).toBeInTheDocument();
    });
  });
});
