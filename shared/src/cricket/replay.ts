import { applyDelivery } from './engine.js';
import type { DeliveryEventInput, DomainEvent, MatchState } from './types.js';

export interface ReplayOptions {
  /** When true, enforces strictly consecutive seq numbers (prev + 1) to detect missing deliveries. */
  requireContiguousSeq?: boolean;
}

export interface ReplayResult {
  readonly state: MatchState;
  readonly events: readonly DomainEvent[];
}

/**
 * Deterministically reconstructs match state by replaying ordered deliveries
 * from an initial state or persisted snapshot.
 */
export function replayDeliveries(
  initialState: MatchState,
  orderedDeliveries: readonly DeliveryEventInput[],
  options: ReplayOptions = {},
): ReplayResult {
  let state = initialState;
  const allEvents: DomainEvent[] = [];

  for (const delivery of orderedDeliveries) {
    if (options.requireContiguousSeq) {
      if (delivery.seq === undefined) {
        throw new Error('Delivery seq is required when requireContiguousSeq is enabled');
      }
      if (state.lastSeq !== null && delivery.seq !== state.lastSeq + 1) {
        if (delivery.seq <= state.lastSeq) {
          throw new Error(`Duplicate or out-of-order delivery seq ${delivery.seq}`);
        }
        throw new Error(`Missing delivery between seq ${state.lastSeq} and ${delivery.seq}`);
      }
    }

    const result = applyDelivery(state, delivery);
    state = result.state;
    allEvents.push(...result.events);
  }

  return {
    state,
    events: allEvents,
  };
}
