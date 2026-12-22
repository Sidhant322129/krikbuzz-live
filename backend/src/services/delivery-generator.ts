import type { DeliveryEventInput, MatchState } from '@krikbuzz/shared';

/**
 * Generates a realistic, legal T20 delivery for the given MatchState.
 * Accepts an injectable rng() function so tests remain 100% deterministic.
 */
export function generateSimulatedDelivery(
  state: MatchState,
  rng: () => number = Math.random,
): DeliveryEventInput {
  const innings = state.currentInnings;
  const maxBowlerBalls = state.config.maxOversPerBowler * state.config.ballsPerOver;

  // Choose an eligible bowler (continue mid-over, or pick next eligible at over start)
  let bowlerId = innings.currentOver.bowlerId;
  if (!bowlerId) {
    const eligible = innings.bowlingSquad.filter((id) => {
      if (id === innings.lastCompletedOverBowlerId) return false;
      const stats = innings.bowlers[id];
      return !stats || stats.legalBalls < maxBowlerBalls;
    });
    bowlerId = eligible[Math.floor(rng() * eligible.length)] ?? innings.bowlingSquad[0]!;
  }

  const base = {
    strikerId: innings.strikerId,
    nonStrikerId: innings.nonStrikerId,
    bowlerId,
  };

  const roll = rng();

  // Wide (4%)
  if (roll < 0.04) {
    return { ...base, batterRuns: 0, extraType: 'wide', extraRuns: 1 };
  }

  // No-ball (2%)
  if (roll < 0.06) {
    const nbBat = rng() < 0.25 ? 4 : rng() < 0.4 ? 1 : 0;
    return {
      ...base,
      batterRuns: nbBat,
      extraType: 'no_ball',
      extraRuns: 1,
      ...(nbBat === 4 ? { boundary: 'four' as const } : {}),
    };
  }

  // Wicket (5%, only run-out allowed during free hit)
  if (roll < 0.11) {
    if (innings.freeHitActive) {
      return {
        ...base,
        batterRuns: 0,
        extraType: 'none',
        extraRuns: 0,
        isWicket: true,
        wicketType: 'run_out',
        dismissedPlayerId: innings.strikerId,
      };
    }
    const wicketTypes = ['bowled', 'caught', 'lbw', 'run_out'] as const;
    const wicketType = wicketTypes[Math.floor(rng() * wicketTypes.length)] ?? 'bowled';
    return {
      ...base,
      batterRuns: 0,
      extraType: 'none',
      extraRuns: 0,
      isWicket: true,
      wicketType,
      dismissedPlayerId: innings.strikerId,
    };
  }

  // Six (7%)
  if (roll < 0.18) {
    return { ...base, batterRuns: 6, extraType: 'none', extraRuns: 0, boundary: 'six' };
  }

  // Four (14%)
  if (roll < 0.32) {
    return { ...base, batterRuns: 4, extraType: 'none', extraRuns: 0, boundary: 'four' };
  }

  // Running deliveries (0, 1, 2, 3)
  if (roll < 0.62) {
    return { ...base, batterRuns: 0, extraType: 'none', extraRuns: 0 };
  }
  if (roll < 0.86) {
    return { ...base, batterRuns: 1, extraType: 'none', extraRuns: 0 };
  }
  if (roll < 0.96) {
    return { ...base, batterRuns: 2, extraType: 'none', extraRuns: 0 };
  }
  return { ...base, batterRuns: 3, extraType: 'none', extraRuns: 0 };
}
