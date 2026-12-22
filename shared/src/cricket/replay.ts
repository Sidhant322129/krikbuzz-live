import { applyDelivery } from './engine.js';
import type { DeliveryEventInput, DomainEvent, MatchState } from './types.js';

export interface ReplayOptions {
  /** When true, enforces strictly consecutive positive safe-integer seq numbers (prev + 1). */
  requireContiguousSeq?: boolean;
  /** Optional expected sequence number of the first delivery in orderedDeliveries. */
  expectedStartSeq?: number;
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

  for (let i = 0; i < orderedDeliveries.length; i++) {
    const delivery = orderedDeliveries[i]!;

    if (options.requireContiguousSeq) {
      if (delivery.seq === undefined || !Number.isSafeInteger(delivery.seq) || delivery.seq <= 0) {
        throw new Error(
          'Delivery seq must be a positive safe integer when requireContiguousSeq is enabled',
        );
      }

      if (
        i === 0 &&
        options.expectedStartSeq !== undefined &&
        delivery.seq !== options.expectedStartSeq
      ) {
        throw new Error(
          `Missing first delivery: expected seq ${options.expectedStartSeq} but received ${delivery.seq}`,
        );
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
