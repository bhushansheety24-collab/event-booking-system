import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection';
import { migrate } from '../src/db/migrate';
import { withImmediateTransaction } from '../src/db/transaction';
import { createTestContext, futureEvent, insertUser, login, type TestContext } from './helpers';

describe('seat capacity ledger', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  it('rebuilds seat capacity for an existing database without dropping bookings', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ebs-legacy-'));
    const databasePath = path.join(dir, 'legacy.sqlite');
    const legacy = new DatabaseSync(databasePath);
    legacy.exec('PRAGMA foreign_keys = ON');
    legacy.exec(`
      CREATE TABLE roles (name TEXT PRIMARY KEY);
      INSERT INTO roles (name) VALUES ('user');
      CREATE TABLE users (
        id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
        name TEXT NOT NULL, role TEXT NOT NULL REFERENCES roles(name), created_at TEXT NOT NULL
      );
      CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
      INSERT INTO categories (id, name) VALUES (1, 'concert');
      CREATE TABLE events (
        id INTEGER PRIMARY KEY, event_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, venue TEXT NOT NULL,
        category_id INTEGER NOT NULL REFERENCES categories(id), starts_at TEXT NOT NULL,
        ticket_price_cents INTEGER NOT NULL, seats_available INTEGER NOT NULL,
        version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE booking_statuses (code TEXT PRIMARY KEY);
      INSERT INTO booking_statuses (code) VALUES ('confirmed'), ('cancelled');
      CREATE TABLE bookings (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
        event_id INTEGER NOT NULL REFERENCES events(id), tickets INTEGER NOT NULL,
        unit_price_cents INTEGER NOT NULL, total_price_cents INTEGER NOT NULL,
        booked_at TEXT NOT NULL, status TEXT NOT NULL REFERENCES booking_statuses(code), cancelled_at TEXT
      );
    `);
    legacy.prepare(
      `INSERT INTO users (id, email, password_hash, name, role, created_at)
       VALUES (1, 'ada@example.com', 'hash', 'Ada', 'user', '2026-06-01T12:00:00.000Z')`,
    ).run();
    legacy.prepare(
      `INSERT INTO events (
         id, event_code, name, venue, category_id, starts_at, ticket_price_cents,
         seats_available, version, created_at, updated_at
       ) VALUES (7, 'JAZZ-01', 'Jazz Night', 'Town Hall', 1, '2026-07-01T18:00:00.000Z', 2500, 8, 3, '2026-06-01T12:00:00.000Z', '2026-06-01T12:00:00.000Z')`,
    ).run();
    legacy.prepare(
      `INSERT INTO bookings (
         id, user_id, event_id, tickets, unit_price_cents, total_price_cents, booked_at, status
       ) VALUES (4, 1, 7, 2, 2500, 5000, '2026-06-01T12:00:00.000Z', 'confirmed')`,
    ).run();
    legacy.close();

    const upgraded = openDatabase(databasePath);
    try {
      migrate(upgraded);
      const event = upgraded.prepare(
        'SELECT event_code, seats_available, seat_capacity, version FROM events WHERE id = 7',
      ).get() as { event_code: string; seats_available: number; seat_capacity: number; version: number };
      const booking = upgraded.prepare('SELECT tickets, status FROM bookings WHERE id = 4').get() as { tickets: number; status: string };
      expect(event).toMatchObject({ event_code: 'JAZZ-01', seats_available: 8, seat_capacity: 10, version: 3 });
      expect(booking).toMatchObject({ tickets: 2, status: 'confirmed' });
    } finally {
      upgraded.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a confirmed booking that would exceed seat capacity and rolls the seat change back', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, seatsAvailable: 2 });
    const eventId = created.body.event.id as number;

    expect(() => withImmediateTransaction(context.db, () => {
      context.db.prepare(
        `UPDATE events
         SET seats_available = seats_available - 1, version = version + 1
         WHERE id = ?`,
      ).run(eventId);
      context.db.prepare(
        `INSERT INTO bookings (
           user_id, event_id, tickets, unit_price_cents, total_price_cents, booked_at, status
         ) VALUES (1, ?, 3, 2500, 7500, '2026-06-01T12:00:00.000Z', 'confirmed')`,
      ).run(eventId);
    })).toThrow(/seat capacity/);

    const event = context.db.prepare(
      'SELECT seats_available, seat_capacity FROM events WHERE id = ?',
    ).get(eventId) as { seats_available: number; seat_capacity: number };
    const bookings = context.db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE event_id = ?').get(eventId) as { n: number };
    expect(event.seats_available).toBe(2);
    expect(event.seat_capacity).toBe(2);
    expect(Number(bookings.n)).toBe(0);
  });

  it('grows capacity when an admin adds seats', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const ada = await login(context.app, 'ada@example.com', 'password1');
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, seatsAvailable: 2 });
    const eventId = created.body.event.id as number;
    await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${ada}`)
      .send({ tickets: 2 });
    await request(context.app)
      .post(`/api/events/${eventId}/add-seats`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ seats: 5 });

    const event = context.db.prepare(
      'SELECT seats_available, seat_capacity FROM events WHERE id = ?',
    ).get(eventId) as { seats_available: number; seat_capacity: number };
    const sold = context.db.prepare(
      `SELECT COALESCE(SUM(tickets), 0) AS sold FROM bookings WHERE event_id = ? AND status = 'confirmed'`,
    ).get(eventId) as { sold: number };
    expect(event.seats_available).toBe(5);
    expect(event.seat_capacity).toBe(7);
    expect(event.seats_available + Number(sold.sold)).toBe(event.seat_capacity);
  });
});
