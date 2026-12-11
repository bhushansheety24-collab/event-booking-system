import type { DatabaseSync } from 'node:sqlite';
import { toIso, type Clock } from '../../clock';
import { HttpError, isUniqueViolation } from '../../errors';
import { toCents } from '../../money';
import { EVENT_SELECT, toEventDto, type EventDto, type EventRow } from './event.mapper';

export interface EventWrite {
  eventCode: string;
  name: string;
  venue: string;
  category: string;
  startsAt: string;
  ticketPrice: number;
  seatsAvailable: number;
}

export interface EventPatch {
  eventCode?: string;
  name?: string;
  venue?: string;
  category?: string;
  startsAt?: string;
  ticketPrice?: number;
  version?: number;
}

export interface EventSearch {
  name?: string;
  venue?: string;
  category?: string;
  from?: string;
  to?: string;
  minPrice?: number;
  maxPrice?: number;
}

const CATEGORIES = ['concert', 'conference', 'sports', 'theatre'] as const;

export function createEvent(db: DatabaseSync, clock: Clock, input: EventWrite): EventDto {
  const now = toIso(clock.now());
  const categoryId = resolveCategory(db, input.category);
  const startsAt = requireInstant(input.startsAt, 'Event date and time');
  const price = toCents(input.ticketPrice, 'Ticket price');
  requireWholeSeats(input.seatsAvailable, 'Seats available');

  try {
    const inserted = db.prepare(
      `INSERT INTO events (
         event_code, name, venue, category_id, starts_at, ticket_price_cents,
         seats_available, seat_capacity, version, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      input.eventCode.trim(),
      input.name.trim(),
      input.venue.trim(),
      categoryId,
      startsAt,
      price,
      input.seatsAvailable,
      input.seatsAvailable,
      now,
      now,
    );
    return requireEvent(db, Number(inserted.lastInsertRowid));
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, `An event with code '${input.eventCode.trim()}' already exists`);
    }
    throw error;
  }
}

export function updateEvent(db: DatabaseSync, clock: Clock, id: number, patch: EventPatch): EventDto {
  const current = requireEvent(db, id);
  if (patch.version !== undefined && patch.version !== current.version) {
    throw new HttpError(409, 'This event was updated by someone else. Refresh and try again.');
  }

  const eventCode = patch.eventCode?.trim() ?? current.eventCode;
  const name = patch.name?.trim() ?? current.name;
  const venue = patch.venue?.trim() ?? current.venue;
  const categoryId = resolveCategory(db, patch.category ?? current.category);
  const startsAt = patch.startsAt ? requireInstant(patch.startsAt, 'Event date and time') : current.startsAt;
  const price = patch.ticketPrice === undefined
    ? currentPriceCents(db, id)
    : toCents(patch.ticketPrice, 'Ticket price');
  const now = toIso(clock.now());

  try {
    const result = db.prepare(
      `UPDATE events
       SET event_code = ?, name = ?, venue = ?, category_id = ?, starts_at = ?,
           ticket_price_cents = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
    ).run(eventCode, name, venue, categoryId, startsAt, price, now, id, current.version);

    if (Number(result.changes) !== 1) {
      throw new HttpError(409, 'This event was updated by someone else. Refresh and try again.');
    }
    return requireEvent(db, id);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, `An event with code '${eventCode}' already exists`);
    }
    throw error;
  }
}

export function deleteEvent(db: DatabaseSync, id: number): void {
  requireEvent(db, id);
  const booking = db.prepare('SELECT id FROM bookings WHERE event_id = ? LIMIT 1').get(id) as { id: number } | undefined;
  if (booking) {
    throw new HttpError(409, 'Cannot delete an event that has bookings');
  }
  db.prepare('DELETE FROM events WHERE id = ?').run(id);
}

export function listUpcomingEvents(db: DatabaseSync, clock: Clock): EventDto[] {
  const rows = db.prepare(
    `${EVENT_SELECT} WHERE e.starts_at > ? ORDER BY e.starts_at ASC, e.id ASC`,
  ).all(toIso(clock.now())) as unknown as EventRow[];
  return rows.map(toEventDto);
}

export function searchEvents(db: DatabaseSync, clock: Clock, query: EventSearch): EventDto[] {
  const fromWasProvided = query.from !== undefined;
  const from = query.from ? startOfRange(query.from) : toIso(clock.now());
  const to = query.to ? endOfRange(query.to) : null;
  if (query.minPrice !== undefined && query.maxPrice !== undefined && query.minPrice > query.maxPrice) {
    throw new HttpError(400, 'minPrice cannot be greater than maxPrice');
  }

  const rows = db.prepare(
    `${EVENT_SELECT}
     WHERE (
         (@inclusive = 1 AND e.starts_at >= @from)
         OR (@inclusive = 0 AND e.starts_at > @from)
       )
       AND (@to IS NULL OR e.starts_at <= @to)
       AND (@name IS NULL OR e.name LIKE @name ESCAPE '\\')
       AND (@venue IS NULL OR e.venue LIKE @venue ESCAPE '\\')
       AND (@category IS NULL OR lower(c.name) = lower(@category))
       AND (@minPrice IS NULL OR e.ticket_price_cents >= @minPrice)
       AND (@maxPrice IS NULL OR e.ticket_price_cents <= @maxPrice)
     ORDER BY e.starts_at ASC, e.id ASC`,
  ).all({
    from,
    inclusive: fromWasProvided ? 1 : 0,
    to,
    name: query.name ? containsPattern(query.name) : null,
    venue: query.venue ? containsPattern(query.venue) : null,
    category: query.category?.trim() || null,
    minPrice: query.minPrice === undefined ? null : toCents(query.minPrice, 'minPrice'),
    maxPrice: query.maxPrice === undefined ? null : toCents(query.maxPrice, 'maxPrice'),
  }) as unknown as EventRow[];

  return rows.map(toEventDto);
}

export function requireEvent(db: DatabaseSync, id: number): EventDto {
  const row = db.prepare(`${EVENT_SELECT} WHERE e.id = ?`).get(id) as EventRow | undefined;
  if (!row) throw new HttpError(404, 'Event not found');
  return toEventDto(row);
}

function currentPriceCents(db: DatabaseSync, id: number): number {
  const row = db.prepare('SELECT ticket_price_cents FROM events WHERE id = ?').get(id) as
    | { ticket_price_cents: number }
    | undefined;
  if (!row) throw new HttpError(404, 'Event not found');
  return row.ticket_price_cents;
}

function resolveCategory(db: DatabaseSync, category: string): number {
  const normalized = category.trim().toLowerCase();
  const row = db.prepare('SELECT id FROM categories WHERE lower(name) = ?').get(normalized) as { id: number } | undefined;
  if (!row) {
    throw new HttpError(400, `Unknown category '${category.trim()}'. Expected one of: ${CATEGORIES.join(', ')}.`);
  }
  return row.id;
}

function requireInstant(value: string, field: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new HttpError(400, `${field} must be a valid date and time`);
  }
  return parsed.toISOString();
}

function requireWholeSeats(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new HttpError(400, `${field} must be a whole number of at least 0`);
  }
}

function containsPattern(value: string): string {
  const escaped = value.trim().replace(/[\\%_]/g, (char) => `\\${char}`);
  return `%${escaped}%`;
}

function startOfRange(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00.000Z`).toISOString();
  return requireInstant(value, 'from');
}

function endOfRange(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T23:59:59.999Z`).toISOString();
  return requireInstant(value, 'to');
}
