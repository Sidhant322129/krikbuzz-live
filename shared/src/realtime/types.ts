import type { BoundaryType, ExtraType, SecondaryExtraType, WicketType } from '../cricket/types.js';

export type WsConnectionState =
  'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'CATCHING_UP' | 'OFFLINE' | 'ERROR';

export interface BallScoreSnapshot {
  readonly inningsNumber: number;
  readonly totalRuns: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly runRate: number;
}

/**
 * Mandatory WebSocket ball delivery contract.
 * Every delivery frame MUST contain { type: "ball", matchId, seq: <positiveInteger> }.
 */
export interface BallWsMessage {
  readonly type: 'ball';
  readonly matchId: string;
  readonly seq: number;
  readonly cycleId: string;
  readonly inningsNumber: number;
  readonly overNumber: number;
  readonly deliveryIndex: number;
  readonly legalBallCount: number;
  readonly strikerId: string;
  readonly nonStrikerId: string;
  readonly bowlerId: string;
  readonly batterRuns: number;
  readonly extraRuns: number;
  readonly extraType: ExtraType;
  readonly secondaryExtraType?: SecondaryExtraType;
  readonly secondaryExtraRuns?: number;
  readonly totalRuns: number;
  readonly isLegalDelivery: boolean;
  readonly isWicket: boolean;
  readonly wicketType: WicketType | null;
  readonly dismissedPlayerId: string | null;
  readonly boundaryType?: BoundaryType;
  readonly freeHitDelivery?: boolean;
  readonly bowledAt: string;
  readonly replayed: boolean;
  readonly score?: BallScoreSnapshot;
}

export interface WsErrorMessage {
  readonly type: 'error';
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

export type WsServerMessage = BallWsMessage | WsErrorMessage;
