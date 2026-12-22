import type { AuthResponse, LoginRequest, PublicUser, SignupRequest } from '@krikbuzz/shared';
import type { UserRecord, UserRepository } from '../repositories/user.repository.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { signAccessToken, type TokenConfig } from '../utils/token.js';

export class AuthError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export interface AuthServiceConfig {
  bcryptSaltRounds: number;
  token: TokenConfig;
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === '23505'
  );
}

// Pre-computed bcrypt hash used when login email is not found to equalize timing.
const DUMMY_PASSWORD_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8uW7k2pK6cV1L5hX0wW6t9lE1k2h7G';

export interface AuthService {
  signup(input: SignupRequest): Promise<AuthResponse>;
  login(input: LoginRequest): Promise<AuthResponse>;
  getMe(userId: string): Promise<PublicUser>;
}

export function createAuthService(
  userRepository: UserRepository | null,
  config: AuthServiceConfig,
): AuthService {
  function requireRepo(): UserRepository {
    if (!userRepository) {
      throw new AuthError(503, 'Authentication service is temporarily unavailable');
    }
    return userRepository;
  }

  return {
    async signup(input: SignupRequest): Promise<AuthResponse> {
      const repo = requireRepo();
      const passwordHash = await hashPassword(input.password, config.bcryptSaltRounds);

      let created: UserRecord;
      try {
        created = await repo.createFan({
          name: input.name,
          email: input.email,
          passwordHash,
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new AuthError(409, 'An account with this email already exists');
        }
        throw err;
      }

      const token = signAccessToken({ sub: created.id, role: created.role }, config.token);
      return {
        token,
        user: toPublicUser(created),
      };
    },

    async login(input: LoginRequest): Promise<AuthResponse> {
      const repo = requireRepo();
      const user = await repo.findByEmail(input.email);

      if (!user) {
        await verifyPassword(input.password, DUMMY_PASSWORD_HASH);
        throw new AuthError(401, 'Invalid email or password');
      }

      const isValid = await verifyPassword(input.password, user.passwordHash);
      if (!isValid) {
        throw new AuthError(401, 'Invalid email or password');
      }

      const token = signAccessToken({ sub: user.id, role: user.role }, config.token);
      return {
        token,
        user: toPublicUser(user),
      };
    },

    async getMe(userId: string): Promise<PublicUser> {
      const repo = requireRepo();
      const user = await repo.findById(userId);
      if (!user) {
        throw new AuthError(401, 'Authentication required');
      }
      return toPublicUser(user);
    },
  };
}
