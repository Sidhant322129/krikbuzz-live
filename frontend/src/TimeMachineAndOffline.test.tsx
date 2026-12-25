import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MatchMomentPanel } from './components/MatchMomentPanel';
import { MatchLayout } from './components/MatchLayout';
import { AuthProvider } from './context/AuthContext';
import * as offlineStore from './lib/offline-scorecard';

describe('MatchMomentPanel (Match Time Machine)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('displays pinned "As of" alongside separate LIVE badge and sends asOfSeq to Ask AI', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        answer: 'As of seq #42 — Innings 1: 45/2 in 4.0 overs (CRR 11.25).',
        intent: 'current_score',
        source: 'direct_db',
        evidence: {
          matchId: 'demo',
          cycleId: 'c1',
          inningsNumber: 1,
          verifiedThroughSeq: 42,
          asOfSeq: 42,
          isHistorical: true,
          toolName: 'getCurrentScore',
          refs: ['innings:1', 'seq:42'],
        },
      }),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const onReturn = vi.fn();
    render(
      <MatchMomentPanel
        matchId="demo"
        seq={42}
        liveLastSeq={58}
        snapshot={{
          matchId: 'demo',
          title: 'Alpha vs Beta',
          seq: 42,
          liveLastSeq: 58,
          cycleId: 'c1',
          cycleNumber: 1,
          isCurrentCycle: true,
          inningsNumber: 1,
          battingTeamCode: 'ALP',
          bowlingTeamCode: 'BET',
          totalRuns: 45,
          wickets: 2,
          legalBalls: 24,
          overs: '4.0',
          runRate: 11.25,
          targetRuns: null,
          requiredRunRate: null,
          battersAtCrease: [],
          currentBowler: null,
          partnership: null,
          delivery: {
            seq: 42,
            cycleId: 'c1',
            cycleNumber: 1,
            inningsNumber: 1,
            overNumber: 3,
            deliveryIndex: 6,
            legalBallCount: 6,
            strikerName: 'Batter A',
            nonStrikerName: 'Batter B',
            bowlerName: 'Bowler C',
            dismissedPlayerName: 'Batter A',
            batterRuns: 0,
            extraRuns: 0,
            extraType: 'none',
            secondaryExtraType: 'none',
            secondaryExtraRuns: 0,
            totalRuns: 0,
            isLegalDelivery: true,
            isWicket: true,
            wicketType: 'bowled',
            boundaryType: 'none',
            freeHitDelivery: false,
            bowledAt: '2026-12-24T00:00:00.000Z',
            commentaryText: '3.6: WICKET! Batter A bowled.',
            commentarySource: 'fallback',
          },
        }}
        loading={false}
        error={null}
        onReturnToLive={onReturn}
        onDismiss={vi.fn()}
      />,
    );

    expect(screen.getByText(/As of seq #42/i)).toBeInTheDocument();
    expect(screen.getByText(/LIVE #58/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'What is the score?' }));

    await waitFor(() => {
      expect(screen.getByText(/As of seq #42 — Innings 1: 45\/2/)).toBeInTheDocument();
    });

    const body = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    );
    expect(body).toEqual({ question: 'What is the score?', asOfSeq: 42 });

    fireEvent.click(screen.getByRole('button', { name: /Return to live/i }));
    expect(onReturn).toHaveBeenCalledTimes(1);
  });
});

describe('MatchLayout offline cold-start (B1)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('mounts cached public scorecard from IndexedDB when /api/health fails', async () => {
    vi.spyOn(offlineStore, 'loadOfflineScorecard').mockResolvedValue({
      matchId: 'demo',
      cycleId: 'c1',
      title: 'Alpha vs Beta',
      status: 'live',
      inningsNumber: 1,
      totalRuns: 64,
      wickets: 2,
      legalBalls: 42,
      overs: '7.0',
      runRate: 9.14,
      lastSeq: 42,
      recentBalls: [],
      syncedAt: '2026-12-24T06:00:00.000Z',
    });

    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/matches/demo']}>
          <Routes>
            <Route path="/matches/:matchId" element={<MatchLayout />}>
              <Route index element={<div>Offline Scorecard Mounted</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Offline — showing cached public scorecard snapshot/i),
      ).toBeInTheDocument();
    });
    expect(screen.getByText('Offline Scorecard Mounted')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
  });
});
