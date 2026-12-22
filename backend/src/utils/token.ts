import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import type { UserRole } from '@krikbuzz/shared';

export interface TokenConfig {
  secret: string;
  expiresIn: string;
  issuer: string;
  audience: string;
}

export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
}

const ALLOWED_ALGORITHM: jwt.Algorithm = 'HS256';

function assertStrongSecret(secret: string): void {
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be configured with at least 32 characters');
  }
}

export function signAccessToken(claims: AccessTokenClaims, config: TokenConfig): string {
  assertStrongSecret(config.secret);

  const options: SignOptions = {
    algorithm: ALLOWED_ALGORITHM,
    subject: claims.sub,
    issuer: config.issuer,
    audience: config.audience,
    expiresIn: config.expiresIn as SignOptions['expiresIn'],
  };

  return jwt.sign({ role: claims.role }, config.secret, options);
}

export function verifyAccessToken(token: string, config: TokenConfig): AccessTokenClaims {
  assertStrongSecret(config.secret);

  const decoded = jwt.verify(token, config.secret, {
    algorithms: [ALLOWED_ALGORITHM],
    issuer: config.issuer,
    audience: config.audience,
  });

  if (!decoded || typeof decoded !== 'object') {
    throw new Error('Invalid token payload');
  }

  const payload = decoded as JwtPayload;
  if (typeof payload.sub !== 'string' || !payload.sub) {
    throw new Error('Token subject is missing');
  }
  if (payload.role !== 'fan' && payload.role !== 'admin') {
    throw new Error('Token role is invalid');
  }

  return {
    sub: payload.sub,
    role: payload.role,
  };
}
