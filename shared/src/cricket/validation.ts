import { DISALLOWED_ON_NO_BALL_OR_FREE_HIT } from './constants.js';
import type { DeliveryEventInput, MatchState } from './types.js';

export function isLegalExtra(extraType: DeliveryEventInput['extraType']): boolean {
  return extraType === 'none' || extraType === 'bye' || extraType === 'leg_bye';
}

export function validateDelivery(state: MatchState, delivery: DeliveryEventInput): void {
  if (state.phase === 'completed') {
    throw new Error('Cannot apply delivery after match is completed');
  }

  const innings = state.currentInnings;
  if (innings.completed) {
    throw new Error('Cannot apply delivery to a completed innings');
  }

  if (delivery.strikerId === delivery.nonStrikerId) {
    throw new Error('Striker and non-striker must be different players');
  }

  if (delivery.strikerId !== innings.strikerId || delivery.nonStrikerId !== innings.nonStrikerId) {
    throw new Error('Delivery batters do not match current crease state');
  }

  if (!innings.bowlingSquad.includes(delivery.bowlerId)) {
    throw new Error('Bowler does not belong to the bowling team');
  }

  const isStartOfNewOver =
    innings.currentOver.legalBalls === 0 && innings.currentOver.deliveryEvents === 0;
  if (isStartOfNewOver) {
    if (innings.lastCompletedOverBowlerId === delivery.bowlerId) {
      throw new Error('Bowler cannot bowl consecutive overs');
    }
  } else if (innings.currentOver.bowlerId !== delivery.bowlerId) {
    throw new Error('Cannot change bowler mid-over');
  }

  const existingBowler = innings.bowlers[delivery.bowlerId];
  const maxBowlerBalls = state.config.maxOversPerBowler * state.config.ballsPerOver;
  if (existingBowler && existingBowler.legalBalls >= maxBowlerBalls) {
    throw new Error('Bowler has reached maximum allowed overs');
  }

  if (
    !Number.isInteger(delivery.batterRuns) ||
    delivery.batterRuns < 0 ||
    delivery.batterRuns > 6
  ) {
    throw new Error('batterRuns must be an integer between 0 and 6');
  }

  if (!Number.isInteger(delivery.extraRuns) || delivery.extraRuns < 0) {
    throw new Error('extraRuns must be a non-negative integer');
  }

  if (delivery.extraType === 'none' && delivery.extraRuns !== 0) {
    throw new Error('extraRuns must be 0 when extraType is none');
  }

  if (delivery.extraType === 'wide') {
    if (delivery.extraRuns < 1) {
      throw new Error('Wide delivery must have at least 1 extra run');
    }
    if (delivery.batterRuns !== 0) {
      throw new Error('Wide delivery cannot include batter runs');
    }
  }

  if (delivery.extraType === 'no_ball') {
    if (delivery.extraRuns < 1) {
      throw new Error('No-ball delivery must have at least 1 extra run');
    }
    const secType = delivery.secondaryExtraType ?? 'none';
    const secRuns = delivery.secondaryExtraRuns ?? 0;
    if (secType !== 'none') {
      if (!Number.isInteger(secRuns) || secRuns < 1) {
        throw new Error(`secondaryExtraRuns must be >= 1 when secondaryExtraType is ${secType}`);
      }
      if (delivery.batterRuns !== 0) {
        throw new Error(`No-ball with ${secType} cannot include batter runs`);
      }
      if (delivery.extraRuns !== 1 + secRuns) {
        throw new Error(
          'For no-ball with secondary extras, extraRuns must equal 1 + secondaryExtraRuns',
        );
      }
    } else {
      if (secRuns !== 0) {
        throw new Error('secondaryExtraRuns must be 0 when secondaryExtraType is none');
      }
      if (delivery.extraRuns !== 1) {
        throw new Error('No-ball without secondary extras must have extraRuns equal to 1');
      }
    }
  } else if (
    (delivery.secondaryExtraType && delivery.secondaryExtraType !== 'none') ||
    (delivery.secondaryExtraRuns ?? 0) > 0
  ) {
    throw new Error('secondaryExtraType/secondaryExtraRuns are only allowed on a no_ball');
  }

  if (delivery.extraType === 'bye' || delivery.extraType === 'leg_bye') {
    if (delivery.extraRuns < 1) {
      throw new Error(`${delivery.extraType} delivery must have at least 1 extra run`);
    }
    if (delivery.batterRuns !== 0) {
      throw new Error(`${delivery.extraType} delivery cannot include batter runs`);
    }
  }

  if (delivery.seq !== undefined) {
    if (!Number.isSafeInteger(delivery.seq) || delivery.seq <= 0) {
      throw new Error('Delivery seq must be a positive safe integer');
    }
    if (state.lastSeq !== null && delivery.seq <= state.lastSeq) {
      throw new Error(
        `Delivery seq ${delivery.seq} must be greater than last seq ${state.lastSeq}`,
      );
    }
  }

  if (delivery.isWicket) {
    if (!delivery.wicketType || !delivery.dismissedPlayerId) {
      throw new Error('Wicket delivery must specify wicketType and dismissedPlayerId');
    }
    if (
      delivery.dismissedPlayerId !== delivery.strikerId &&
      delivery.dismissedPlayerId !== delivery.nonStrikerId
    ) {
      throw new Error('Dismissed player must be one of the active batters');
    }
    if (
      delivery.extraType === 'no_ball' &&
      DISALLOWED_ON_NO_BALL_OR_FREE_HIT.has(delivery.wicketType)
    ) {
      throw new Error(`${delivery.wicketType} is not allowed on a no-ball`);
    }
    if (innings.freeHitActive && delivery.wicketType !== 'run_out') {
      throw new Error(`${delivery.wicketType} is not allowed on a free hit`);
    }
    if (
      delivery.extraType === 'wide' &&
      delivery.wicketType !== 'run_out' &&
      delivery.wicketType !== 'stumped'
    ) {
      throw new Error(`${delivery.wicketType} is not allowed on a wide`);
    }
    if (delivery.wicketType === 'stumped' && delivery.dismissedPlayerId !== delivery.strikerId) {
      throw new Error('Only the striker can be stumped');
    }
    if (innings.wickets >= state.config.maxWickets) {
      throw new Error('Cannot take another wicket after all out');
    }
    if (delivery.nextBatterId !== undefined) {
      if (!innings.battingOrder.includes(delivery.nextBatterId)) {
        throw new Error('Next batter must belong to the batting team roster');
      }
      const existingBatter = innings.batters[delivery.nextBatterId];
      if (existingBatter && existingBatter.status === 'out') {
        throw new Error('Dismissed batter cannot return to play');
      }
      if (
        delivery.nextBatterId === delivery.strikerId ||
        delivery.nextBatterId === delivery.nonStrikerId
      ) {
        throw new Error('Next batter cannot be an active batter');
      }
    }
  } else if (delivery.wicketType || delivery.dismissedPlayerId) {
    throw new Error('wicketType/dismissedPlayerId must be omitted when isWicket is false');
  }
}
