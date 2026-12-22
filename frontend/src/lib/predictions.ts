import type {
  CreatePredictionRequest,
  CreatePredictionResponse,
  LeaderboardResponse,
  MyPredictionsResponse,
} from '@krikbuzz/shared';

export class PredictionApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'PredictionApiError';
  }
}

async function parseError(res: Response): Promise<PredictionApiError> {
  try {
    const body = (await res.json()) as { error?: string; code?: string };
    return new PredictionApiError(
      res.status,
      body.error ?? `Request failed (HTTP ${res.status})`,
      body.code,
    );
  } catch {
    return new PredictionApiError(res.status, `Request failed (HTTP ${res.status})`);
  }
}

export async function fetchLeaderboard(
  matchId: string,
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal,
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as LeaderboardResponse;
}

export async function fetchMyPredictions(
  matchId: string,
  token: string,
  signal?: AbortSignal,
): Promise<MyPredictionsResponse> {
  const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    cache: 'no-store',
    signal,
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as MyPredictionsResponse;
}

export async function submitPrediction(
  matchId: string,
  token: string,
  payload: CreatePredictionRequest,
): Promise<CreatePredictionResponse> {
  const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as CreatePredictionResponse;
}
