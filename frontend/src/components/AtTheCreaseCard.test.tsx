import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ScorecardBatterRow, ScorecardBowlerRow } from '@krikbuzz/shared';
import { AtTheCreaseCard } from './AtTheCreaseCard';

const BATTERS: ScorecardBatterRow[] = [
  {
    playerId: 'b1',
    name: 'Aarav Patel',
    role: 'batter',
    runs: 22,
    ballsFaced: 14,
    fours: 3,
    sixes: 0,
    strikeRate: 157.1,
    status: 'batting',
    dismissalText: 'batting',
  },
  {
    playerId: 'b2',
    name: 'Kabir Rao',
    role: 'batter',
    runs: 0,
    ballsFaced: 0,
    fours: 0,
    sixes: 0,
    strikeRate: 0,
    status: 'batting',
    dismissalText: 'batting',
  },
];

const BOWLER: ScorecardBowlerRow = {
  playerId: 'bw1',
  name: 'Ishaan Bhat',
  role: 'bowler',
  legalBalls: 13,
  overs: '2.1',
  maidens: 0,
  runsConceded: 18,
  wickets: 1,
  economy: 8.31,
  wides: 0,
  noBalls: 0,
};

describe('AtTheCreaseCard authoritative crease state', () => {
  it('assigns striker indicator by authoritative strikerId, never array index', () => {
    render(
      <AtTheCreaseCard
        battingTeamName="Mumbai Mariners"
        currentBatters={BATTERS}
        currentBowler={BOWLER}
        currentPartnership={null}
        strikerId="b2"
        isLive
      />,
    );

    const strikerMarker = screen.getByLabelText('striker');
    expect(strikerMarker.parentElement).toHaveTextContent('Kabir Rao*');
    expect(screen.getByText('Aarav Patel')).not.toHaveTextContent('*');
  });

  it('omits striker marker when strikerId is unavailable and shows pending bowler between overs', () => {
    render(
      <AtTheCreaseCard
        battingTeamName="Mumbai Mariners"
        currentBatters={BATTERS}
        currentBowler={null}
        currentPartnership={null}
        strikerId={null}
        isLive
        layout="horizontal"
      />,
    );

    expect(screen.queryByLabelText('striker')).not.toBeInTheDocument();
    expect(screen.getByText('Between overs')).toBeInTheDocument();
    expect(screen.getByText('Next bowler not yet confirmed')).toBeInTheDocument();
  });
});
