import type { DatabaseSync } from 'node:sqlite';
import { toIso, type Clock } from '../../clock';
import { HttpError, VersionConflict, isBusy } from '../../errors';
import { fromCents } from '../../money';
import type { EventDto } from '../events/event.mapper';
import { requireEvent } from '../events/event.service';
import { withImmediateTransaction } from '../../db/transaction';
import { findReplayBookingId, requestFingerprint, storeIdempotencyKey } from './idempotency';
import { type LockMode } from './lock-mode';

export type { LockMode } from './lock-mode';

const MAX_ATTEMPTS = 8;
const BUSY_MESSAGE = 'The event is busy because another booking is in progress. Please retry.';

export interface BookCommand {
  userId: number;
  eventId: number;
  tickets: number;
  lock: LockMode;
  /** Widens the gap between the seat read and the seat write. Tests use it to force a race. */
  raceDelayMs?: number;
  /** When set, a repeat of the same booking returns the original row. */
  idempotencyKey?: string;
  /** Test override. Production retries an optimistic conflict this many times. */
  maxAttempts?: number;
  /**
   * Test barrier. Index 0 is arrivals, index 1 is the party size, index 2 is released.
   * Both bookings read the version, then wait here, so the compare-and-swap can conflict.
   */
  peerGate?: Int32Array;
}

export interface BookResult {
  booking: BookingDto;
  replayed: boolean;
}

export interface CancelCommand {
  userId: number;
  bookingId: number;
  lock: LockMode;
}

export interface AddSeatsCommand {
  eventId: number;
  seats: number;
  lock: LockMode;
}

export interface BookingDto {
  id: number;
  userId: number;
  eventId: number;
  tickets: number;
  unitPrice: number;
  totalPrice: number;
  bookedAt: string;
  status: 'confirmed' | 'cancelled';
  cancelledAt: string | null;
  event: {
    eventCode: string;
    name: string;
    venue: string;
    startsAt: string;
    seatsAvailable: number;
  };
}

interface BookingRow {
  id: number;
  user_id: number;
  event_id: number;
  tickets: number;
  unit_price_cents: number;
  total_price_cents: number;
  booked_at: string;
  status: 'confirmed' | 'cancelled';
  cancelled_at: string | null;
  event_code: string;
  event_name: string;
  venue: string;
  starts_at: string;
  seats_available: number;
}

/**
 * Books tickets and decreases seats by the same amount.
 * Optimistic mode reads the version first, then writes only if that version is
 * still current. Pessimistic mode holds the write reservation for the whole
 * read-check-update so a second booking cannot decide from a stale seat count.
 */
export function bookTickets(db: DatabaseSync, clock: Clock, command: BookCommand): BookResult {
  if (command.lock === 'optimistic') return bookOptimistic(db, clock, command);
  return bookPessimistic(db, clock, command);
}

export function addSeats(db: DatabaseSync, clock: Clock, command: AddSeatsCommand): EventDto {
  if (!Number.isInteger(command.seats) || command.seats < 1) {
    throw new HttpError(400, 'Seats must be a whole number of at least 1');
  }
  if (command.lock === 'optimistic') return changeSeatsOptimistic(db, clock, command.eventId, command.seats);
  return changeSeatsPessimistic(db, clock, command.eventId, command.seats);
}

export function cancelBooking(db: DatabaseSync, clock: Clock, command: CancelCommand): BookingDto {
  if (command.lock === 'optimistic') return cancelOptimistic(db, clock, command);
  return cancelPessimistic(db, clock, command);
}

export function listMyBookings(db: DatabaseSync, userId: number): BookingDto[] {
  const rows = db.prepare(`${BOOKING_SELECT} WHERE b.user_id = ? ORDER BY b.booked_at DESC, b.id DESC`).all(userId) as unknown as BookingRow[];
  return rows.map(toBookingDto);
}

function bookPessimistic(db: DatabaseSync, clock: Clock, command: BookCommand): BookResult {
  const bookedAt = toIso(clock.now());
  const fingerprint = command.idempotencyKey
    ? requestFingerprint(command.eventId, command.tickets)
    : undefined;
  return guardBusy(() => withImmediateTransaction(db, () => {
    const replay = takeReplay(db, command, fingerprint);
    if (replay) return replay;
    const event = requireEvent(db, command.eventId);
    assertBookable(event, command.tickets, clock.now());
    pause(command.raceDelayMs);
    const updated = db.prepare(
      `UPDATE events
       SET seats_available = seats_available - ?, version = version + 1, updated_at = ?
       WHERE id = ? AND seats_available >= ?`,
    ).run(command.tickets, bookedAt, event.id, command.tickets);
    if (Number(updated.changes) !== 1) {
      throw insufficientSeats(command.tickets, event.seatsAvailable);
    }
    return persistBooking(db, command, fingerprint, priceCents(db, event.id), bookedAt);
  }));
}

function bookOptimistic(db: DatabaseSync, clock: Clock, command: BookCommand): BookResult {
  const bookedAt = toIso(clock.now());
  const fingerprint = command.idempotencyKey
    ? requestFingerprint(command.eventId, command.tickets)
    : undefined;
  const attempts = command.maxAttempts ?? MAX_ATTEMPTS;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const seen = requireEvent(db, command.eventId);
    if (!command.idempotencyKey) {
      assertBookable(seen, command.tickets, clock.now());
    }
    // The wait sits outside the write transaction on purpose. Both bookings can
    // hold the same version, and only the version predicate decides the winner.
    waitForPeers(command.peerGate);
    pause(command.raceDelayMs);
    try {
      return withImmediateTransaction(db, () => {
        const replay = takeReplay(db, command, fingerprint);
        if (replay) return replay;
        if (Date.parse(seen.startsAt) <= clock.now().getTime()) {
          throw new HttpError(400, 'This event has already started and can no longer be booked');
        }
        const updated = db.prepare(
          `UPDATE events
           SET seats_available = seats_available - ?, version = version + 1, updated_at = ?
           WHERE id = ? AND version = ? AND seats_available >= ?`,
        ).run(command.tickets, bookedAt, seen.id, seen.version, command.tickets);
        if (Number(updated.changes) !== 1) {
          const current = requireEvent(db, command.eventId);
          if (current.version !== seen.version) throw new VersionConflict();
          throw insufficientSeats(command.tickets, current.seatsAvailable);
        }
        return persistBooking(db, command, fingerprint, priceCents(db, seen.id), bookedAt);
      });
    } catch (error) {
      if (error instanceof VersionConflict || isBusy(error)) {
        if (attempt === attempts) throw giveUp(error, 'Could not complete the booking because the event was updated at the same time. Please try again.');
        continue;
      }
      throw error;
    }
  }
  throw new HttpError(409, 'Could not complete the booking because the event was updated at the same time. Please try again.');
}

function changeSeatsPessimistic(db: DatabaseSync, clock: Clock, eventId: number, seats: number): EventDto {
  const now = toIso(clock.now());
  return guardBusy(() => withImmediateTransaction(db, () => {
    const event = requireEvent(db, eventId);
    db.prepare(
      `UPDATE events
       SET seats_available = seats_available + ?, seat_capacity = seat_capacity + ?,
           version = version + 1, updated_at = ?
       WHERE id = ?`,
    ).run(seats, seats, now, event.id);
    return requireEvent(db, event.id);
  }));
}

function changeSeatsOptimistic(db: DatabaseSync, clock: Clock, eventId: number, seats: number): EventDto {
  const now = toIso(clock.now());
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const event = requireEvent(db, eventId);
    try {
      return withImmediateTransaction(db, () => {
        const updated = db.prepare(
          `UPDATE events
           SET seats_available = seats_available + ?, seat_capacity = seat_capacity + ?,
               version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?`,
        ).run(seats, seats, now, event.id, event.version);
        if (Number(updated.changes) !== 1) throw new VersionConflict();
        return requireEvent(db, event.id);
      });
    } catch (error) {
      if ((error instanceof VersionConflict || isBusy(error)) && attempt < MAX_ATTEMPTS) continue;
      if (error instanceof VersionConflict || isBusy(error)) {
        throw giveUp(error, 'Could not add seats because the event was updated at the same time. Please try again.');
      }
      throw error;
    }
  }
  throw new HttpError(409, 'Could not add seats because the event was updated at the same time. Please try again.');
}

function cancelPessimistic(db: DatabaseSync, clock: Clock, command: CancelCommand): BookingDto {
  const cancelledAt = toIso(clock.now());
  return guardBusy(() => withImmediateTransaction(db, () => {
    const booking = requireOwnedCancellable(db, command.userId, command.bookingId, clock.now());
    markCancelled(db, booking.id, cancelledAt);
    restoreSeats(db, booking.event_id, booking.tickets, cancelledAt);
    return requireBooking(db, booking.id);
  }));
}

function cancelOptimistic(db: DatabaseSync, clock: Clock, command: CancelCommand): BookingDto {
  const cancelledAt = toIso(clock.now());
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const preview = requireOwnedCancellable(db, command.userId, command.bookingId, clock.now());
    const event = requireEvent(db, preview.event_id);
    try {
      return withImmediateTransaction(db, () => {
        const booking = requireOwnedCancellable(db, command.userId, command.bookingId, clock.now());
        const updated = db.prepare(
          `UPDATE events
           SET seats_available = seats_available + ?, version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?`,
        ).run(booking.tickets, cancelledAt, event.id, event.version);
        if (Number(updated.changes) !== 1) throw new VersionConflict();
        markCancelled(db, booking.id, cancelledAt);
        return requireBooking(db, booking.id);
      });
    } catch (error) {
      if ((error instanceof VersionConflict || isBusy(error)) && attempt < MAX_ATTEMPTS) continue;
      if (error instanceof VersionConflict || isBusy(error)) {
        throw giveUp(error, 'Could not cancel the booking because the event was updated at the same time. Please try again.');
      }
      throw error;
    }
  }
  throw new HttpError(409, 'Could not cancel the booking because the event was updated at the same time. Please try again.');
}

function assertBookable(event: EventDto, tickets: number, now: Date): void {
  if (!Number.isInteger(tickets) || tickets < 1) {
    throw new HttpError(400, 'Tickets must be a whole number of at least 1');
  }
  if (Date.parse(event.startsAt) <= now.getTime()) {
    throw new HttpError(400, 'This event has already started and can no longer be booked');
  }
  if (tickets > event.seatsAvailable) {
    throw insufficientSeats(tickets, event.seatsAvailable);
  }
}

function insufficientSeats(tickets: number, seatsAvailable: number): HttpError {
  return new HttpError(400, `Not enough seats available. Requested ${tickets} but only ${seatsAvailable} remain.`);
}

function priceCents(db: DatabaseSync, eventId: number): number {
  const row = db.prepare('SELECT ticket_price_cents FROM events WHERE id = ?').get(eventId) as
    | { ticket_price_cents: number }
    | undefined;
  if (!row) throw new HttpError(404, 'Event not found');
  return row.ticket_price_cents;
}

function takeReplay(db: DatabaseSync, command: BookCommand, fingerprint: string | undefined): BookResult | undefined {
  if (!command.idempotencyKey || !fingerprint) return undefined;
  const bookingId = findReplayBookingId(db, command.userId, command.idempotencyKey, fingerprint);
  if (bookingId === undefined) return undefined;
  return { booking: requireBooking(db, bookingId), replayed: true };
}

function persistBooking(
  db: DatabaseSync,
  command: BookCommand,
  fingerprint: string | undefined,
  unitPriceCents: number,
  bookedAt: string,
): BookResult {
  const bookingId = insertBooking(db, command, unitPriceCents, bookedAt);
  if (command.idempotencyKey && fingerprint) {
    storeIdempotencyKey(db, {
      userId: command.userId,
      idempotencyKey: command.idempotencyKey,
      fingerprint,
      bookingId,
      createdAt: bookedAt,
    });
  }
  return { booking: requireBooking(db, bookingId), replayed: false };
}

function insertBooking(db: DatabaseSync, command: BookCommand, unitPriceCents: number, bookedAt: string): number {
  const total = unitPriceCents * command.tickets;
  const result = db.prepare(
    `INSERT INTO bookings (
       user_id, event_id, tickets, unit_price_cents, total_price_cents, booked_at, status, cancelled_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'confirmed', NULL)`,
  ).run(command.userId, command.eventId, command.tickets, unitPriceCents, total, bookedAt);
  return Number(result.lastInsertRowid);
}

interface OwnedBooking {
  id: number;
  user_id: number;
  event_id: number;
  tickets: number;
  status: 'confirmed' | 'cancelled';
  starts_at: string;
}

function requireOwnedCancellable(db: DatabaseSync, userId: number, bookingId: number, now: Date): OwnedBooking {
  const booking = db.prepare(
    `SELECT b.id, b.user_id, b.event_id, b.tickets, b.status, e.starts_at
     FROM bookings b
     JOIN events e ON e.id = b.event_id
     WHERE b.id = ?`,
  ).get(bookingId) as OwnedBooking | undefined;

  if (!booking) throw new HttpError(404, 'Booking not found');
  if (booking.user_id !== userId) {
    throw new HttpError(403, 'Only the user who made this booking can cancel it');
  }
  if (booking.status === 'cancelled') {
    throw new HttpError(409, 'This booking has already been cancelled');
  }
  if (Date.parse(booking.starts_at) <= now.getTime()) {
    throw new HttpError(400, 'A booking can only be cancelled before the event starts');
  }
  return booking;
}

function markCancelled(db: DatabaseSync, bookingId: number, cancelledAt: string): void {
  const updated = db.prepare(
    `UPDATE bookings
     SET status = 'cancelled', cancelled_at = ?
     WHERE id = ? AND status = 'confirmed'`,
  ).run(cancelledAt, bookingId);
  if (Number(updated.changes) !== 1) {
    throw new HttpError(409, 'This booking has already been cancelled');
  }
}

function restoreSeats(db: DatabaseSync, eventId: number, tickets: number, updatedAt: string): void {
  db.prepare(
    `UPDATE events
     SET seats_available = seats_available + ?, version = version + 1, updated_at = ?
     WHERE id = ?`,
  ).run(tickets, updatedAt, eventId);
}

const BOOKING_SELECT = `
  SELECT
    b.id, b.user_id, b.event_id, b.tickets, b.unit_price_cents, b.total_price_cents,
    b.booked_at, b.status, b.cancelled_at,
    e.event_code, e.name AS event_name, e.venue, e.starts_at, e.seats_available
  FROM bookings b
  JOIN events e ON e.id = b.event_id
`;

function requireBooking(db: DatabaseSync, id: number): BookingDto {
  const row = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id) as BookingRow | undefined;
  if (!row) throw new HttpError(404, 'Booking not found');
  return toBookingDto(row);
}

function toBookingDto(row: BookingRow): BookingDto {
  return {
    id: row.id,
    userId: row.user_id,
    eventId: row.event_id,
    tickets: row.tickets,
    unitPrice: fromCents(row.unit_price_cents),
    totalPrice: fromCents(row.total_price_cents),
    bookedAt: row.booked_at,
    status: row.status,
    cancelledAt: row.cancelled_at,
    event: {
      eventCode: row.event_code,
      name: row.event_name,
      venue: row.venue,
      startsAt: row.starts_at,
      seatsAvailable: row.seats_available,
    },
  };
}

function guardBusy<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (isBusy(error)) throw new HttpError(503, BUSY_MESSAGE);
    throw error;
  }
}

function giveUp(error: unknown, conflictMessage: string): HttpError {
  if (isBusy(error)) return new HttpError(503, BUSY_MESSAGE);
  return new HttpError(409, conflictMessage);
}

function waitForPeers(gate: Int32Array | undefined): void {
  if (!gate) return;
  const party = Atomics.load(gate, 1);
  const arrived = Atomics.add(gate, 0, 1) + 1;
  if (arrived >= party) {
    Atomics.store(gate, 2, 1);
    Atomics.notify(gate, 2, party);
    return;
  }
  const deadline = Date.now() + 10_000;
  while (Atomics.load(gate, 2) === 0) {
    if (Date.now() > deadline) {
      throw new HttpError(503, BUSY_MESSAGE);
    }
    Atomics.wait(gate, 2, 0, 200);
  }
}

function pause(ms: number | undefined): void {
  if (!ms || ms <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
