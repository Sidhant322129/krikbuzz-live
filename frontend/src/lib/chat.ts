import type { ChatHistoryResponse, PostChatResponse } from '@krikbuzz/shared';

export class ChatApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterSeconds?: number,
    public readonly reasonCode?: string,
  ) {
    super(message);
    this.name = 'ChatApiError';
  }
}

async function parseError(res: Response): Promise<ChatApiError> {
  const retryHeader = res.headers.get('Retry-After');
  const retryHeaderSecs = retryHeader ? Number(retryHeader) : undefined;
  try {
    const body = (await res.json()) as {
      error?: string;
      retryAfterSeconds?: number;
      reasonCode?: string;
    };
    return new ChatApiError(
      res.status,
      body.error ?? `Request failed (HTTP ${res.status})`,
      body.retryAfterSeconds ?? (Number.isFinite(retryHeaderSecs) ? retryHeaderSecs : undefined),
      body.reasonCode,
    );
  } catch {
    return new ChatApiError(
      res.status,
      `Request failed (HTTP ${res.status})`,
      Number.isFinite(retryHeaderSecs) ? retryHeaderSecs : undefined,
    );
  }
}

export async function fetchChatHistory(
  matchId: string,
  options: { limit?: number; cursor?: string; signal?: AbortSignal } = {},
): Promise<ChatHistoryResponse> {
  const params = new URLSearchParams();
  params.set('limit', String(options.limit ?? 30));
  if (options.cursor) params.set('cursor', options.cursor);

  const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: options.signal,
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as ChatHistoryResponse;
}

export async function postChatMessage(
  matchId: string,
  token: string,
  text: string,
): Promise<PostChatResponse> {
  const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as PostChatResponse;
}
