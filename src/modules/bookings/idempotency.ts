import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { HttpError } from '../../errors';

export function requestFingerprint(eventId: number, tickets: number): string {
  return createHash('sha256').update(`${eventId}:${tickets}`).digest('hex');
}

interface IdempotencyRow {
  request_hash: string;
  booking_id: number;
}

/**
 * Looks up a key already stored for this user.
 * A matching fingerprint means the caller should return that booking.
 * A different fingerprint is a conflict and must not create another booking.
 * No row means this is the first time the key has been seen.
 */
export function findReplayBookingId(
  db: DatabaseSync,
  userId: number,
  idempotencyKey: string,
  fingerprint: string,
): number | undefined {
  const existing = db.prepare(
    `SELECT request_hash, booking_id
     FROM idempotency_keys
     WHERE user_id = ? AND idempotency_key = ?`,
  ).get(userId, idempotencyKey) as IdempotencyRow | undefined;

  if (!existing) return undefined;
  if (existing.request_hash !== fingerprint) {
    throw new HttpError(409, 'This Idempotency-Key was already used for a different booking request');
  }
  return existing.booking_id;
}

export function storeIdempotencyKey(
  db: DatabaseSync,
  input: { userId: number; idempotencyKey: string; fingerprint: string; bookingId: number; createdAt: string },
): void {
  db.prepare(
    `INSERT INTO idempotency_keys (user_id, idempotency_key, request_hash, booking_id, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(input.userId, input.idempotencyKey, input.fingerprint, input.bookingId, input.createdAt);
}
