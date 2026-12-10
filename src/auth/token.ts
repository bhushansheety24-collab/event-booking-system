import jwt from 'jsonwebtoken';
import type { AuthUser } from '../http';
import { HttpError } from '../errors';

interface TokenClaims {
  sub: string;
  email: string;
  role: 'user' | 'admin';
}

export function signToken(user: AuthUser, secret: string): string {
  const claims: TokenClaims = { sub: String(user.id), email: user.email, role: user.role };
  return jwt.sign(claims, secret, { expiresIn: '7d' });
}

export function verifyToken(token: string, secret: string): AuthUser {
  try {
    const decoded = jwt.verify(token, secret);
    if (typeof decoded !== 'object' || decoded === null) {
      throw new HttpError(401, 'Invalid or expired token');
    }
    const claims = decoded as Partial<TokenClaims>;
    const id = Number(claims.sub);
    if (!Number.isInteger(id) || id < 1 || (claims.role !== 'user' && claims.role !== 'admin')) {
      throw new HttpError(401, 'Invalid or expired token');
    }
    if (typeof claims.email !== 'string') {
      throw new HttpError(401, 'Invalid or expired token');
    }
    return { id, email: claims.email, role: claims.role };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, 'Invalid or expired token');
  }
}
