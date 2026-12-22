import {
  authResponseSchema,
  publicUserSchema,
  type AuthResponse,
  type LoginRequest,
  type PublicUser,
  type SignupRequest,
} from '@krikbuzz/shared';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

async function parseJsonError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (typeof body.error === 'string' && body.error.trim().length > 0) {
      return body.error;
    }
  } catch {
    // Ignore non-JSON body.
  }
  return `Request failed with HTTP ${response.status}`;
}

export async function signupApi(input: SignupRequest): Promise<AuthResponse> {
  const response = await fetch('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    throw new ApiClientError(response.status, await parseJsonError(response));
  }

  return authResponseSchema.parse(await response.json());
}

export async function loginApi(input: LoginRequest): Promise<AuthResponse> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    throw new ApiClientError(response.status, await parseJsonError(response));
  }

  return authResponseSchema.parse(await response.json());
}

export async function fetchMeApi(token: string, signal?: AbortSignal): Promise<PublicUser> {
  const response = await fetch('/api/auth/me', {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    cache: 'no-store',
    signal,
  });

  if (!response.ok) {
    throw new ApiClientError(response.status, await parseJsonError(response));
  }

  const data = (await response.json()) as { user?: unknown };
  return publicUserSchema.parse(data.user);
}
