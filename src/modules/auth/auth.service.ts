import type { DatabaseSync } from 'node:sqlite';
import { hashPassword, verifyPassword } from '../../auth/password';
import { toIso, type Clock } from '../../clock';
import { HttpError, isUniqueViolation } from '../../errors';
import type { AuthUser } from '../../http';

interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  name: string;
  role: 'user' | 'admin';
}

export interface PublicUser {
  id: number;
  email: string;
  name: string;
  role: 'user' | 'admin';
}

export function registerUser(
  db: DatabaseSync,
  clock: Clock,
  input: { name: string; email: string; password: string },
): PublicUser {
  const email = input.email.trim().toLowerCase();
  try {
    const result = db.prepare(
      `INSERT INTO users (email, password_hash, name, role, created_at)
       VALUES (?, ?, ?, 'user', ?)`,
    ).run(email, hashPassword(input.password), input.name.trim(), toIso(clock.now()));
    return { id: Number(result.lastInsertRowid), email, name: input.name.trim(), role: 'user' };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, 'An account with this email already exists');
    }
    throw error;
  }
}

export function authenticate(
  db: DatabaseSync,
  input: { email: string; password: string },
): AuthUser & { name: string } {
  const email = input.email.trim().toLowerCase();
  const row = db.prepare(
    'SELECT id, email, password_hash, name, role FROM users WHERE email = ?',
  ).get(email) as UserRow | undefined;

  if (!row || !verifyPassword(input.password, row.password_hash)) {
    throw new HttpError(401, 'Invalid email or password');
  }

  return { id: row.id, email: row.email, name: row.name, role: row.role };
}
