import { Worker } from 'node:worker_threads';
import request from 'supertest';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, futureEvent, insertUser, login, type TestContext } from './helpers';
import type { LockMode } from '../src/modules/bookings/booking.service';

const workerFile = fileURLToPath(new URL('./workers/book-worker.ts', import.meta.url));

interface Attempt {
  ok: boolean;
  message?: string;
  bookingId?: number;
}

describe('concurrent bookings', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  async function armEvent(seats: number, buyers: number): Promise<{ eventId: number; userIds: number[] }> {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    const userIds = Array.from({ length: buyers }, (_, index) => {
      const inserted = context.db.prepare(
        `INSERT INTO users (email, password_hash, name, role, created_at)
         VALUES (?, 'not-used', ?, 'user', '2026-06-01T12:00:00.000Z')`,
      ).run(`buyer${index}@example.com`, `Buyer ${index}`);
      return Number(inserted.lastInsertRowid);
    });
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, seatsAvailable: seats, ticketPrice: 10 });
    expect(created.status).toBe(201);
    return { eventId: created.body.event.id as number, userIds };
  }

  async function race(lock: LockMode, seats: number, buyers: number, raceDelayMs = 200): Promise<void> {
    const { eventId, userIds } = await armEvent(seats, buyers);
    const databasePath = context.databasePath;
    context.release();

    const attempts = await Promise.all(userIds.map((userId) => bookInWorker({
      databasePath,
      userId,
      eventId,
      lock,
      raceDelayMs,
    })));

    const db = context.reopen();
    const event = db.prepare(
      'SELECT seats_available, seat_capacity FROM events WHERE id = ?',
    ).get(eventId) as { seats_available: number; seat_capacity: number };
    const confirmed = db.prepare(
      `SELECT COUNT(*) AS rows, COALESCE(SUM(tickets), 0) AS sold
       FROM bookings WHERE event_id = ? AND status = 'confirmed'`,
    ).get(eventId) as { rows: number; sold: number };

    const successes = attempts.filter((attempt) => attempt.ok);
    expect(successes).toHaveLength(seats);
    expect(Number(confirmed.rows)).toBe(seats);
    expect(Number(confirmed.sold)).toBe(seats);
    expect(event.seats_available).toBe(0);
    expect(event.seat_capacity).toBe(seats);
    expect(event.seats_available + Number(confirmed.sold)).toBe(event.seat_capacity);
    expect(attempts.filter((attempt) => !attempt.ok).every((attempt) => /Not enough seats/.test(attempt.message ?? ''))).toBe(true);
  }

  it('does not oversell the last seats under pessimistic locking', async () => {
    await race('pessimistic', 1, 2);
    context.close();
    await race('pessimistic', 5, 8);
  });

  it('does not oversell the last seats under optimistic locking', async () => {
    await race('optimistic', 1, 2);
    context.close();
    await race('optimistic', 5, 8);
  });

  it('lets exactly one of 50 buyers take a single seat under pessimistic locking', async () => {
    await race('pessimistic', 1, 50, 0);
  }, 180_000);

  it('lets exactly one of 50 buyers take a single seat under optimistic locking', async () => {
    await race('optimistic', 1, 50, 0);
  }, 180_000);

  it('rejects a second user after the only seat is already booked', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    insertUser(context.db, { email: 'grace@example.com', password: 'password1', name: 'Grace', role: 'user' });
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const first = await login(context.app, 'ada@example.com', 'password1');
    const second = await login(context.app, 'grace@example.com', 'password1');
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, seatsAvailable: 1, ticketPrice: 10 });
    const eventId = created.body.event.id as number;
    const booked = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${first}`)
      .send({ tickets: 1 });
    const denied = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${second}`)
      .send({ tickets: 1 });

    expect(booked.status).toBe(201);
    expect(denied.status).toBe(400);
    expect(denied.body.error).toMatch(/Not enough seats/);
    const event = context.db.prepare(
      'SELECT seats_available, seat_capacity FROM events WHERE id = ?',
    ).get(eventId) as { seats_available: number; seat_capacity: number };
    const rows = context.db.prepare(
      `SELECT COUNT(*) AS n FROM bookings WHERE event_id = ? AND status = 'confirmed'`,
    ).get(eventId) as { n: number };
    expect(event).toMatchObject({ seats_available: 0, seat_capacity: 1 });
    expect(Number(rows.n)).toBe(1);
  });

  it('returns 409 when an optimistic booking loses the version it read', async () => {
    const { eventId, userIds } = await armEvent(5, 2);
    const databasePath = context.databasePath;
    context.release();
    const peerGate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT * 3));
    peerGate[1] = userIds.length;
    const attempts = await Promise.all(userIds.map((userId) => bookInWorker({
      databasePath,
      userId,
      eventId,
      lock: 'optimistic',
      raceDelayMs: 0,
      maxAttempts: 1,
      peerGate,
    })));

    const db = context.reopen();
    const event = db.prepare(
      'SELECT seats_available, seat_capacity FROM events WHERE id = ?',
    ).get(eventId) as { seats_available: number; seat_capacity: number };
    const confirmed = db.prepare(
      `SELECT COUNT(*) AS rows, COALESCE(SUM(tickets), 0) AS sold
       FROM bookings WHERE event_id = ? AND status = 'confirmed'`,
    ).get(eventId) as { rows: number; sold: number };
    const conflicts = attempts.filter((attempt) => !attempt.ok);

    expect(attempts.filter((attempt) => attempt.ok)).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.message).toMatch(/updated at the same time/);
    expect(Number(confirmed.rows)).toBe(1);
    expect(Number(confirmed.sold)).toBe(1);
    expect(event.seats_available).toBe(4);
    expect(event.seat_capacity).toBe(5);
    expect(event.seats_available + Number(confirmed.sold)).toBe(event.seat_capacity);
  });
});

function bookInWorker(input: {
  databasePath: string;
  userId: number;
  eventId: number;
  lock: LockMode;
  raceDelayMs?: number;
  maxAttempts?: number;
  peerGate?: Int32Array;
}): Promise<Attempt> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, {
      execArgv: ['--import', 'tsx'],
      workerData: {
        tickets: 1,
        now: '2026-06-01T12:00:00.000Z',
        raceDelayMs: input.raceDelayMs ?? 200,
        maxAttempts: input.maxAttempts,
        peerGate: input.peerGate,
        databasePath: input.databasePath,
        userId: input.userId,
        eventId: input.eventId,
        lock: input.lock,
      },
    });
    let attempt: Attempt = { ok: false, message: 'Worker ended without a result' };
    worker.on('message', (message: Attempt) => {
      attempt = message;
    });
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code === 0) resolve(attempt);
      else reject(new Error(`booking worker exited with code ${code}`));
    });
  });
}
