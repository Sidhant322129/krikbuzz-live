export type AiErrorCode =
  | 'AI_DISABLED'
  | 'AI_TIMEOUT'
  | 'AI_RATE_LIMITED'
  | 'AI_CIRCUIT_OPEN'
  | 'AI_MALFORMED_RESPONSE'
  | 'AI_PROVIDER_ERROR';

export class AiServiceError extends Error {
  constructor(
    public readonly code: AiErrorCode,
    message: string,
    public readonly retryable: boolean = false,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'AiServiceError';
  }
}
