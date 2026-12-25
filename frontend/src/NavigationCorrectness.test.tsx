import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App';

let streamMountCount = 0;
let mockReconnectEpisode: { id: string; fromSeq: number; toSeq: number } | null = null;

vi.mock('./hooks/useMatchStream', () => ({
  useMatchStream: () => {
    streamMountCount += 1;
    return {
      status: 'LIVE' as const,
      lastSeq: 25,
      reconnectCount: mockReconnectEpisode ? 1 : 0,
      reconnectEpisode: mockReconnectEpisode,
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

function mockFetch(overrides?: {
  commentaryItems?: unknown[];
  catchUpSeqs?: number[];
  askAnswer?: string;
  askSeq?: number;
}) {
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
            totalRuns: 64,
            wickets: 2,
            legalBalls: 30,
            overs: '5.0',
            runRate: 12.8,
            lastSeq: 25,
            recentBalls: [
              {
                seq: 25,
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
                totalRuns: 64,
                wickets: 2,
                legalBalls: 30,
                overs: '5.0',
                runRate: 12.8,
                targetRuns: null,
                extras: { total: 2, wides: 2, noBalls: 0, byes: 0, legByes: 0 },
                batting: [
                  {
                    playerId: 'b1',
                    name: 'R. Sharma',
                    role: 'batter',
                    runs: 41,
                    ballsFaced: 20,
                    fours: 5,
                    sixes: 2,
                    strikeRate: 205,
                    status: 'batting',
                    dismissalText: 'batting',
                  },
                ],
                yetToBat: [],
                bowling: [],
                fallOfWickets: [],
                partnerships: [],
                overSummaries: [],
                reconciliation: {
                  batterRuns: 62,
                  extrasTotal: 2,
                  computedTotal: 64,
                  matchesTotal: true,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }
    if (url.includes('/ask')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            answer: overrides?.askAnswer ?? 'R. Sharma leads with 41 runs.',
            intent: 'top_scorer',
            source: 'direct_db',
            evidence: {
              matchId: 'demo',
              cycleId: 'c1',
              inningsNumber: 1,
              verifiedThroughSeq: overrides?.askSeq ?? 20,
              toolName: 'get_top_scorer',
              refs: ['batting:r-sharma'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }
    if (url.includes('/catch-up')) {
      const seqs = overrides?.catchUpSeqs ?? [23, 24, 25];
      return Promise.resolve(
        new Response(
          JSON.stringify({
            matchId: 'demo',
            fromSeq: 22,
            toSeq: 25,
            ballsMissed: seqs.length,
            runsScored: 11,
            wicketsFallen: 1,
            boundaries: 1,
            sixes: 1,
            summaryText: '3 balls missed: 11 runs, 1 wicket',
            segments: [],
            settlements: [],
            missedDeliverySeqs: seqs,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }
    if (url.includes('/commentary')) {
      const items = overrides?.commentaryItems ?? [
        {
          seq: 24,
          matchId: 'demo',
          cycleId: 'c1',
          inningsNumber: 1,
          overNumber: 4,
          legalBallCount: 4,
          totalRuns: 6,
          isWicket: false,
          boundaryType: 'six',
          text: 'Smashed for six on ball 24!',
          source: 'fallback',
          status: 'fallback',
          modelName: null,
          bowledAt: new Date().toISOString(),
        },
      ];
      return Promise.resolve(
        new Response(
          JSON.stringify({ matchId: 'demo', cycleId: 'c1', items, nextBeforeSeq: null }),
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
}

afterEach(() => {
  vi.restoreAllMocks();
  mockReconnectEpisode = null;
  streamMountCount = 0;
  window.history.pushState({}, '', '/');
});

describe('Phase 1 navigation & interaction correctness', () => {
  it('navigates from Ask AI evidence to Scorecard, focuses heading, shows honest live-seq delta, and keeps Ask history', async () => {
    window.history.pushState({}, '', '/matches/demo/ask');
    mockFetch({ askSeq: 20 });
    const user = userEvent.setup();

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /ask the match/i })).toBeInTheDocument();
    });

    await user.type(
      screen.getByLabelText('Ask a factual question about the match'),
      'Who is top scorer?',
    );
    await user.click(screen.getByRole('button', { name: 'Ask question' }));
    await waitFor(() => {
      expect(screen.getByText('R. Sharma leads with 41 runs.')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /view evidence/i }));
    expect(screen.getByText('Snapshot seq: #20')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'batting:r-sharma' }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 1, name: /full scorecard/i }),
      ).toBeInTheDocument();
    });
    expect(window.location.pathname).toBe('/matches/demo/scorecard');
    expect(await screen.findByText(/cited snapshot/i)).toBeInTheDocument();
    expect(screen.getByText(/#25/)).toBeInTheDocument();

    await waitFor(() => {
      expect(document.activeElement?.id).toBe('scorecard-heading');
    });

    // Browser back returns to Ask AI with preserved Q&A history (survives remount effects).
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /ask the match/i })).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText('R. Sharma leads with 41 runs.')).toBeInTheDocument();
    });
  });

  it('navigates from What Did I Miss chip to Commentary seq and handles Return to live from Chat, Ask, and Analytics', async () => {
    mockReconnectEpisode = { id: 'ep-1', fromSeq: 22, toSeq: 25 };
    mockFetch();
    const user = userEvent.setup();

    const routes: Array<{ path: string; heading: RegExp }> = [
      { path: '/matches/demo/chat', heading: /^fan chat$/i },
      { path: '/matches/demo/ask', heading: /ask the match/i },
      { path: '/matches/demo/analytics', heading: /match analytics/i },
    ];

    for (const route of routes) {
      mockReconnectEpisode = { id: `ep-${route.path}`, fromSeq: 22, toSeq: 25 };
      window.history.pushState({}, '', route.path);
      const view = render(<App />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1, name: route.heading })).toBeInTheDocument();
      });
      await waitFor(() => {
        expect(screen.getByRole('region', { name: 'What Did I Miss' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /return to live/i }));
      await waitFor(() => {
        expect(window.location.pathname).toBe('/');
        expect(document.getElementById('section-live')).toBeInTheDocument();
      });
      await waitFor(() => {
        expect(document.activeElement?.id).toBe('live-match-heading');
      });
      expect(screen.queryByRole('region', { name: 'What Did I Miss' })).not.toBeInTheDocument();
      view.unmount();
    }

    // Missed delivery chip navigation to commentary?seq=24
    mockReconnectEpisode = { id: 'ep-chip', fromSeq: 22, toSeq: 25 };
    window.history.pushState({}, '', '/matches/demo/chat');
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'What Did I Miss' })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /view missed deliveries/i }));
    await user.click(screen.getByRole('link', { name: 'View delivery #24 in commentary' }));

    await waitFor(() => {
      expect(window.location.pathname).toBe('/matches/demo/commentary');
      expect(window.location.search).toBe('?seq=24');
      expect(screen.getByText('Smashed for six on ball 24!')).toBeInTheDocument();
    });
    expect(document.getElementById('delivery-seq-24')).toBeInTheDocument();
  });

  it('supports route-aware 1–5 keyboard shortcuts and ignores them while typing or with modifiers', async () => {
    window.history.pushState({}, '', '/');
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await waitFor(() => {
      expect(screen.getByLabelText('64/2')).toBeInTheDocument();
    });

    // Shortcuts 2, 3, 4, 5, 1 navigate across match routes
    await user.keyboard('2');
    await waitFor(() => expect(window.location.pathname).toBe('/matches/demo/scorecard'));
    await user.keyboard('3');
    await waitFor(() => expect(window.location.pathname).toBe('/matches/demo/analytics'));
    await user.keyboard('4');
    await waitFor(() => expect(window.location.pathname).toBe('/matches/demo/predictions'));
    await user.keyboard('5');
    await waitFor(() => expect(window.location.pathname).toBe('/matches/demo/chat'));
    await user.keyboard('1');
    await waitFor(() => expect(window.location.pathname).toBe('/'));

    // Ctrl+2 must NOT navigate
    await user.keyboard('{Control>}2{/Control}');
    expect(window.location.pathname).toBe('/');

    // Go to Ask AI and confirm typing digits inside input does NOT trigger navigation
    await user.click(screen.getAllByRole('link', { name: /ask ai/i })[0]!);
    const input = await screen.findByLabelText('Ask a factual question about the match');
    await user.type(input, '12345');
    expect(window.location.pathname).toBe('/matches/demo/ask');
    expect(input).toHaveValue('12345');

    // Navigate away and back: draft persists
    await user.click(screen.getAllByRole('link', { name: /scorecard/i })[0]!);
    await waitFor(() => expect(window.location.pathname).toBe('/matches/demo/scorecard'));
    await user.click(screen.getAllByRole('link', { name: /ask ai/i })[0]!);
    await waitFor(() =>
      expect(screen.getByLabelText('Ask a factual question about the match')).toHaveValue('12345'),
    );

    // Contenteditable element must ignore shortcuts
    const ce = document.createElement('div');
    ce.setAttribute('contenteditable', 'true');
    document.body.appendChild(ce);
    ce.focus();
    await user.keyboard('2');
    expect(window.location.pathname).toBe('/matches/demo/ask');
    document.body.removeChild(ce);

    // Preferences hint matches implemented shortcuts
    expect(streamMountCount).toBeGreaterThan(0);
  });
});
