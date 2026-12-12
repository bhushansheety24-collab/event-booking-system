import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection';
import { migrate } from '../src/db/migrate';
import { createTestContext, futureEvent, insertUser, login, type TestContext } from './helpers';

const T = '2026-06-01T12:00:00.000Z';

/** QA audit: database constraints, triggers, migrations, and invariants after real API traffic. */
describe('QA: database integrity', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  function seedRows(): { userId: number; eventId: number } {
    context = createTestContext();
    const userId = insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    const event = context.db.prepare(
      `INSERT INTO events (event_code, name, venue, category_id, starts_at, ticket_price_cents,
         seats_available, seat_capacity, version, created_at, updated_at)
       VALUES ('E1', 'Jazz', 'Hall', 1, '2026-07-01T18:00:00.000Z', 2500, 10, 10, 1, ?, ?)`,
    ).run(T, T);
    return { userId, eventId: Number(event.lastInsertRowid) };
  }

  function insertBooking(values: { user: number; event: number; tickets?: number; unit?: number; total?: number; status?: string; cancelledAt?: string | null }) {
    return context.db.prepare(
      `INSERT INTO bookings (user_id, event_id, tickets, unit_price_cents, total_price_cents, booked_at, status, cancelled_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      values.user, values.event, values.tickets ?? 1, values.unit ?? 2500,
      values.total ?? (values.unit ?? 2500) * (values.tickets ?? 1), T, values.status ?? 'confirmed', values.cancelledAt ?? null,
    );
  }

  it('DB-01 enforces foreign keys on bookings, events, users, and idempotency keys', () => {
    const { userId, eventId } = seedRows();
    expect(() => insertBooking({ user: 9999, event: eventId })).toThrow(/FOREIGN KEY/);
    expect(() => insertBooking({ user: userId, event: 9999 })).toThrow(/FOREIGN KEY/);
    // An unknown status is rejected by the status CHECK before the booking_statuses foreign key is evaluated.
    expect(() => insertBooking({ user: userId, event: eventId, status: 'refunded' })).toThrow(/CHECK constraint failed|FOREIGN KEY/);
    expect(() => context.db.prepare(
      "INSERT INTO users (email, password_hash, name, role, created_at) VALUES ('x@example.com', 'h', 'X', 'root', ?)",
    ).run(T)).toThrow(/FOREIGN KEY/);
    expect(() => context.db.prepare(
      `INSERT INTO events (event_code, name, venue, category_id, starts_at, ticket_price_cents, seats_available, seat_capacity, created_at, updated_at)
       VALUES ('E2', 'N', 'V', 999, ?, 0, 1, 1, ?, ?)`,
    ).run(T, T, T)).toThrow(/FOREIGN KEY/);
    expect(() => context.db.prepare(
      "INSERT INTO idempotency_keys (user_id, idempotency_key, request_hash, booking_id, created_at) VALUES (?, 'k', 'h', 9999, ?)",
    ).run(userId, T)).toThrow(/FOREIGN KEY/);
  });

  it('DB-02 blocks deleting an event or user that bookings still reference', () => {
    const { userId, eventId } = seedRows();
    insertBooking({ user: userId, event: eventId });
    expect(() => context.db.prepare('DELETE FROM events WHERE id = ?').run(eventId)).toThrow(/FOREIGN KEY/);
    expect(() => context.db.prepare('DELETE FROM users WHERE id = ?').run(userId)).toThrow(/FOREIGN KEY/);
  });

  it('DB-03 enforces unique email (case-insensitive), event code, and (user, idempotency key)', () => {
    const { userId, eventId } = seedRows();
    expect(() => insertUser(context.db, { email: 'ADA@example.com', password: 'password1', name: 'Dup', role: 'user' })).toThrow(/UNIQUE/);
    const dupEmailMixedCase = () => context.db.prepare(
      "INSERT INTO users (email, password_hash, name, role, created_at) VALUES ('Ada@Example.com', 'h', 'D', 'user', ?)",
    ).run(T);
    expect(dupEmailMixedCase).toThrow(/UNIQUE/);
    expect(() => context.db.prepare(
      `INSERT INTO events (event_code, name, venue, category_id, starts_at, ticket_price_cents, seats_available, seat_capacity, created_at, updated_at)
       VALUES ('E1', 'N', 'V', 1, ?, 0, 1, 1, ?, ?)`,
    ).run(T, T, T)).toThrow(/UNIQUE/);
    const booking = insertBooking({ user: userId, event: eventId });
    const key = context.db.prepare(
      "INSERT INTO idempotency_keys (user_id, idempotency_key, request_hash, booking_id, created_at) VALUES (?, 'same', 'h', ?, ?)",
    );
    key.run(userId, Number(booking.lastInsertRowid), T);
    expect(() => key.run(userId, Number(booking.lastInsertRowid), T)).toThrow(/UNIQUE/);
  });

  it('DB-04 enforces CHECK constraints on prices, seats, tickets, totals, and cancellation state', () => {
    const { userId, eventId } = seedRows();
    expect(() => insertBooking({ user: userId, event: eventId, tickets: 0, total: 0 })).toThrow(/CHECK/);
    expect(() => insertBooking({ user: userId, event: eventId, unit: -1, total: -1 })).toThrow(/CHECK/);
    expect(() => insertBooking({ user: userId, event: eventId, tickets: 2, unit: 100, total: 150 })).toThrow(/CHECK/);
    expect(() => insertBooking({ user: userId, event: eventId, status: 'confirmed', cancelledAt: T })).toThrow(/CHECK/);
    expect(() => insertBooking({ user: userId, event: eventId, status: 'cancelled', cancelledAt: null })).toThrow(/CHECK/);
    expect(() => context.db.prepare('UPDATE events SET seats_available = -1 WHERE id = ?').run(eventId)).toThrow(/CHECK/);
    expect(() => context.db.prepare('UPDATE events SET ticket_price_cents = -1 WHERE id = ?').run(eventId)).toThrow(/CHECK/);
    expect(() => context.db.prepare('UPDATE events SET seat_capacity = -1 WHERE id = ?').run(eventId)).toThrow(/CHECK/);
    expect(() => context.db.prepare('UPDATE events SET version = 0 WHERE id = ?').run(eventId)).toThrow(/CHECK/);
  });

  it('DB-05 the capacity trigger rejects confirmed tickets above seat capacity but allows cancelled rows', () => {
    const { userId, eventId } = seedRows();
    insertBooking({ user: userId, event: eventId, tickets: 10 });
    expect(() => insertBooking({ user: userId, event: eventId, tickets: 1 })).toThrow(/exceed seat capacity/);
    expect(() => insertBooking({ user: userId, event: eventId, tickets: 1, status: 'cancelled', cancelledAt: T })).not.toThrow();
  });

  it('DB-06 running migrate() again is idempotent and keeps data and reference rows intact', () => {
    const { userId, eventId } = seedRows();
    insertBooking({ user: userId, event: eventId, tickets: 2, total: 5000 });
    migrate(context.db);
    migrate(context.db);
    const counts = context.db.prepare(
      `SELECT (SELECT COUNT(*) FROM roles) AS roles, (SELECT COUNT(*) FROM categories) AS categories,
              (SELECT COUNT(*) FROM booking_statuses) AS statuses, (SELECT COUNT(*) FROM bookings) AS bookings,
              (SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger') AS triggers`,
    ).get() as Record<string, number>;
    expect(Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, Number(value)])))
      .toEqual({ roles: 2, categories: 4, statuses: 2, bookings: 1, triggers: 1 });
  });

  it('DB-07 upgrades a legacy database with no seat_capacity and no idempotency table, keeping cancelled bookings out of capacity', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ebs-legacy2-'));
    const file = path.join(dir, 'legacy.sqlite');
    try {
      const legacy = openDatabase(file);
      legacy.exec(`
        CREATE TABLE roles (name TEXT PRIMARY KEY); INSERT INTO roles VALUES ('user');
        CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, name TEXT NOT NULL,
          role TEXT NOT NULL REFERENCES roles(name), created_at TEXT NOT NULL);
        CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE); INSERT INTO categories VALUES (1, 'concert');
        CREATE TABLE events (id INTEGER PRIMARY KEY, event_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, venue TEXT NOT NULL,
          category_id INTEGER NOT NULL REFERENCES categories(id), starts_at TEXT NOT NULL, ticket_price_cents INTEGER NOT NULL,
          seats_available INTEGER NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE booking_statuses (code TEXT PRIMARY KEY); INSERT INTO booking_statuses VALUES ('confirmed'), ('cancelled');
        CREATE TABLE bookings (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), event_id INTEGER NOT NULL REFERENCES events(id),
          tickets INTEGER NOT NULL, unit_price_cents INTEGER NOT NULL, total_price_cents INTEGER NOT NULL, booked_at TEXT NOT NULL,
          status TEXT NOT NULL REFERENCES booking_statuses(code), cancelled_at TEXT);
        INSERT INTO users VALUES (1, 'ada@example.com', 'h', 'Ada', 'user', '${T}');
        INSERT INTO events VALUES (1, 'E1', 'Jazz', 'Hall', 1, '2026-07-01T18:00:00.000Z', 1000, 5, 4, '${T}', '${T}');
        INSERT INTO bookings VALUES (1, 1, 1, 3, 1000, 3000, '${T}', 'confirmed', NULL);
        INSERT INTO bookings VALUES (2, 1, 1, 2, 1000, 2000, '${T}', 'cancelled', '${T}');
      `);
      legacy.close();

      const upgraded = openDatabase(file);
      migrate(upgraded);
      const event = upgraded.prepare('SELECT seats_available, seat_capacity, version FROM events WHERE id = 1').get();
      expect(event).toEqual({ seats_available: 5, seat_capacity: 8, version: 4 });
      const tables = (upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((row) => row.name);
      expect(tables).toContain('idempotency_keys');
      const roles = (upgraded.prepare('SELECT name FROM roles ORDER BY name').all() as Array<{ name: string }>).map((row) => row.name);
      expect(roles).toEqual(['admin', 'user']);
      upgraded.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('DB-08 after mixed API traffic: totals match, no negative seats, no orphan keys, seats + sold = capacity', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    const tokens: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      insertUser(context.db, { email: `u${index}@example.com`, password: 'password1', name: `U${index}`, role: 'user' });
      tokens.push(await login(context.app, `u${index}@example.com`, 'password1'));
    }
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const ids: number[] = [];
    for (const [index, price] of [12.5, 0, 99.99].entries()) {
      const created = await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`)
        .send({ ...futureEvent, eventCode: `MIX-${index}`, seatsAvailable: 6, ticketPrice: price });
      ids.push(created.body.event.id as number);
    }
    const bookingIds: number[] = [];
    for (const [step, token] of [...tokens, ...tokens].entries()) {
      const eventId = ids[step % ids.length];
      const lock = step % 2 ? 'optimistic' : 'pessimistic';
      const response = await request(context.app).post(`/api/events/${eventId}/book`).query({ lock })
        .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `k-${step}`).send({ tickets: 1 + (step % 3) });
      if (response.status === 201) bookingIds.push(response.body.booking.id as number);
      await request(context.app).post(`/api/events/${eventId}/book`).query({ lock })
        .set('Authorization', `Bearer ${token}`).set('Idempotency-Key', `k-${step}`).send({ tickets: 1 + (step % 3) });
    }
    await request(context.app).put(`/api/events/${ids[0]}`).set('Authorization', `Bearer ${admin}`).send({ ticketPrice: 1 });
    await request(context.app).post(`/api/events/${ids[1]}/add-seats`).set('Authorization', `Bearer ${admin}`).send({ seats: 3 });
    for (const bookingId of bookingIds.slice(0, 3)) {
      const owner = context.db.prepare('SELECT user_id FROM bookings WHERE id = ?').get(bookingId) as { user_id: number };
      const email = (context.db.prepare('SELECT email FROM users WHERE id = ?').get(owner.user_id) as { email: string }).email;
      const token = tokens[Number(email.slice(1, 2))];
      await request(context.app).post(`/api/bookings/${bookingId}/cancel`).set('Authorization', `Bearer ${token}`);
    }

    const db = context.db;
    const badTotals = db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE total_price_cents != unit_price_cents * tickets').get() as { n: number };
    const negative = db.prepare('SELECT COUNT(*) AS n FROM events WHERE seats_available < 0 OR seats_available > seat_capacity').get() as { n: number };
    const orphanKeys = db.prepare('SELECT COUNT(*) AS n FROM idempotency_keys k LEFT JOIN bookings b ON b.id = k.booking_id WHERE b.id IS NULL').get() as { n: number };
    const dupKeys = db.prepare('SELECT COUNT(*) AS n FROM (SELECT booking_id FROM idempotency_keys GROUP BY booking_id HAVING COUNT(*) > 1)').get() as { n: number };
    const ledgerMismatch = db.prepare(
      `SELECT COUNT(*) AS n FROM events e
       WHERE e.seats_available + COALESCE((SELECT SUM(tickets) FROM bookings b WHERE b.event_id = e.id AND b.status = 'confirmed'), 0) != e.seat_capacity`,
    ).get() as { n: number };
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    const integrity = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    expect(bookingIds.length).toBeGreaterThan(3);
    expect(Number(badTotals.n)).toBe(0);
    expect(Number(negative.n)).toBe(0);
    expect(Number(orphanKeys.n)).toBe(0);
    expect(Number(dupKeys.n)).toBe(0);
    expect(Number(ledgerMismatch.n)).toBe(0);
    expect(fk).toEqual([]);
    expect(integrity.integrity_check).toBe('ok');
  });

  it('DB-09 enables foreign keys, WAL journal mode, and full synchronous writes on file databases', () => {
    context = createTestContext();
    expect((context.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys).toBe(1);
    expect((context.db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('wal');
    expect((context.db.prepare('PRAGMA synchronous').get() as { synchronous: number }).synchronous).toBe(2);
  });

  it('DB-10 rolls back the seat change when the booking insert fails inside the transaction', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const created = await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send({ ...futureEvent, seatsAvailable: 4 });
    const eventId = created.body.event.id as number;
    // A signed token whose user row is missing makes the INSERT INTO bookings fail on its foreign key
    // after the seat UPDATE has already run in the same transaction.
    const jwt = (await import('jsonwebtoken')).default;
    const ghost = jwt.sign({ sub: '4242', email: 'ghost@example.com', role: 'user' }, 'test-secret');
    for (const lock of ['pessimistic', 'optimistic']) {
      const response = await request(context.app).post(`/api/events/${eventId}/book`).query({ lock })
        .set('Authorization', `Bearer ${ghost}`).send({ tickets: 2 });
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
    const row = context.db.prepare('SELECT seats_available, version FROM events WHERE id = ?').get(eventId);
    expect(row).toEqual({ seats_available: 4, version: 1 });
    expect(Number((context.db.prepare('SELECT COUNT(*) AS n FROM bookings').get() as { n: number }).n)).toBe(0);
  });
});
