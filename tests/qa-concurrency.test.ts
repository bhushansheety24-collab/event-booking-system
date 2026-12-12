import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { openDatabase } from '../src/db/connection';
import type { LockMode } from '../src/modules/bookings/booking.service';
import { createTestContext, futureEvent, insertUser, JWT_SECRET, login, type TestContext } from './helpers';

const bookWorker = fileURLToPath(new URL('./workers/book-worker.ts', import.meta.url));
const cancelWorker = fileURLToPath(new URL('./workers/cancel-worker.ts', import.meta.url));
const holdWorker = fileURLToPath(new URL('./workers/hold-lock-worker.ts', import.meta.url));
const NOW = '2026-06-01T12:00:00.000Z';

interface Outcome {
  ok: boolean;
  message?: string;
}

/** QA audit: concurrency scenarios not covered by tests/concurrency.test.ts. */
describe('QA: seat capacity under concurrency', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  async function seed(seats: number, buyers: number): Promise<{ eventId: number; userIds: number[]; admin: string }> {
    context = createTestContext(NOW);
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    const userIds = Array.from({ length: buyers }, (_, index) =>
      insertUser(context.db, { email: `buyer${index}@example.com`, password: 'password1', name: `Buyer ${index}`, role: 'user' }));
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, seatsAvailable: seats, ticketPrice: 10 });
    return { eventId: created.body.event.id as number, userIds, admin };
  }

  function ledger(eventId: number) {
    const db = context.db;
    const event = db.prepare('SELECT seats_available, seat_capacity FROM events WHERE id = ?').get(eventId) as {
      seats_available: number; seat_capacity: number;
    };
    const sold = db.prepare(
      "SELECT COUNT(*) AS rows, COALESCE(SUM(tickets), 0) AS sold FROM bookings WHERE event_id = ? AND status = 'confirmed'",
    ).get(eventId) as { rows: number; sold: number };
    return { ...event, rows: Number(sold.rows), sold: Number(sold.sold) };
  }

  it.each(['pessimistic', 'optimistic'] as const)(
    'CONC-01 multi-ticket race: 4 buyers want 2 of 5 seats each, exactly 2 succeed (%s)',
    async (lock) => {
      const { eventId, userIds } = await seed(5, 4);
      const databasePath = context.databasePath;
      context.release();
      const outcomes = await Promise.all(userIds.map((userId) =>
        runWorker(bookWorker, { databasePath, userId, eventId, tickets: 2, lock, now: NOW, raceDelayMs: 100 })));
      context.reopen();
      const state = ledger(eventId);
      expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(2);
      expect(outcomes.filter((outcome) => !outcome.ok).every((outcome) => /Not enough seats/.test(outcome.message ?? ''))).toBe(true);
      expect(state).toEqual({ seats_available: 1, seat_capacity: 5, rows: 2, sold: 4 });
    },
  );

  it.each(['pessimistic', 'optimistic'] as const)(
    'CONC-02 two simultaneous cancels of one booking: one succeeds, seats are restored once (%s)',
    async (lock) => {
      const { eventId, userIds } = await seed(5, 1);
      const token = await login(context.app, 'buyer0@example.com', 'password1');
      const booked = await request(context.app).post(`/api/events/${eventId}/book`).set('Authorization', `Bearer ${token}`).send({ tickets: 3 });
      const databasePath = context.databasePath;
      context.release();
      const startGate = new Int32Array(new SharedArrayBuffer(8));
      const workers = [1, 2].map(() =>
        runWorker(cancelWorker, { databasePath, userId: userIds[0], bookingId: booked.body.booking.id, lock, now: NOW, startGate }));
      await waitFor(() => Atomics.load(startGate, 0) === 2);
      Atomics.store(startGate, 1, 1);
      Atomics.notify(startGate, 1);
      const outcomes = await Promise.all(workers);
      context.reopen();
      expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
      expect(outcomes.find((outcome) => !outcome.ok)?.message).toMatch(/already been cancelled|updated at the same time/);
      expect(ledger(eventId)).toEqual({ seats_available: 5, seat_capacity: 5, rows: 0, sold: 0 });
    },
  );

  it('CONC-03 interleaved bookings and cancellations keep seats_available + sold = capacity', async () => {
    const { eventId, userIds } = await seed(3, 6);
    const bookingIds: number[] = [];
    for (const index of [0, 1, 2]) {
      const token = await login(context.app, `buyer${index}@example.com`, 'password1');
      const booked = await request(context.app).post(`/api/events/${eventId}/book`).set('Authorization', `Bearer ${token}`).send({ tickets: 1 });
      bookingIds.push(booked.body.booking.id as number);
    }
    const databasePath = context.databasePath;
    context.release();
    const jobs = [
      ...bookingIds.map((bookingId, index) =>
        runWorker(cancelWorker, { databasePath, userId: userIds[index], bookingId, lock: index % 2 ? 'optimistic' : 'pessimistic', now: NOW })),
      ...[3, 4, 5].map((index) =>
        runWorker(bookWorker, { databasePath, userId: userIds[index], eventId, tickets: 1, lock: index % 2 ? 'optimistic' : 'pessimistic', now: NOW, raceDelayMs: 20 })),
    ];
    const outcomes = await Promise.all(jobs);
    context.reopen();
    const state = ledger(eventId);
    expect(outcomes.slice(0, 3).every((outcome) => outcome.ok)).toBe(true);
    expect(state.seats_available + state.sold).toBe(state.seat_capacity);
    expect(state.sold).toBeLessThanOrEqual(3);
    expect(state.seats_available).toBeGreaterThanOrEqual(0);
    expect(state.rows).toBe(outcomes.slice(3).filter((outcome) => outcome.ok).length);
  });

  it('CONC-04 a burst of 20 simultaneous HTTP booking requests sells exactly 5 seats', async () => {
    const { eventId, userIds } = await seed(5, 20);
    const tokens = await Promise.all(userIds.map((_, index) => login(context.app, `buyer${index}@example.com`, 'password1')));
    const responses = await Promise.all(tokens.map((token) =>
      request(context.app).post(`/api/events/${eventId}/book`).set('Authorization', `Bearer ${token}`).send({ tickets: 1 })));
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(5);
    expect(statuses.filter((status) => status === 400)).toHaveLength(15);
    expect(ledger(eventId)).toEqual({ seats_available: 0, seat_capacity: 5, rows: 5, sold: 5 });
  });

  it('CONC-05 over HTTP: a held write lock yields 503 + Retry-After for book, cancel and add-seats, and a retry succeeds after release', async () => {
    const { eventId, admin } = await seed(5, 1);
    const token = await login(context.app, 'buyer0@example.com', 'password1');
    const booked = await request(context.app).post(`/api/events/${eventId}/book`).set('Authorization', `Bearer ${token}`).send({ tickets: 1 });
    const databasePath = context.databasePath;
    context.release();

    const previous = process.env.SQLITE_BUSY_TIMEOUT_MS;
    process.env.SQLITE_BUSY_TIMEOUT_MS = '250';
    const db = openDatabase(databasePath);
    if (previous === undefined) delete process.env.SQLITE_BUSY_TIMEOUT_MS;
    else process.env.SQLITE_BUSY_TIMEOUT_MS = previous;
    const app = createApp({ db, jwtSecret: JWT_SECRET, clock: { now: () => new Date(NOW) } });

    const releaseGate = new Int32Array(new SharedArrayBuffer(4));
    const holder = new Worker(holdWorker, { execArgv: ['--import', 'tsx'], workerData: { databasePath, release: releaseGate.buffer } });
    const holderDone = new Promise<void>((resolve, reject) => {
      holder.on('error', reject);
      holder.on('exit', () => resolve());
    });
    try {
      await new Promise<void>((resolve, reject) => {
        holder.once('message', () => resolve());
        holder.once('error', reject);
      });
      const blocked = [
        await request(app).post(`/api/events/${eventId}/book`).set('Authorization', `Bearer ${token}`).send({ tickets: 1 }),
        await request(app).post(`/api/events/${eventId}/book`).query({ lock: 'optimistic' }).set('Authorization', `Bearer ${token}`).send({ tickets: 1 }),
        await request(app).post(`/api/bookings/${booked.body.booking.id}/cancel`).set('Authorization', `Bearer ${token}`),
        await request(app).post(`/api/events/${eventId}/add-seats`).set('Authorization', `Bearer ${admin}`).send({ seats: 1 }),
      ];
      for (const response of blocked) {
        expect(response.status).toBe(503);
        expect(response.headers['retry-after']).toBe('1');
        expect(response.body.error).toMatch(/another booking is in progress/);
      }
    } finally {
      Atomics.store(releaseGate, 0, 1);
      Atomics.notify(releaseGate, 0);
      await holderDone;
    }

    const retried = await request(app).post(`/api/events/${eventId}/book`).set('Authorization', `Bearer ${token}`).send({ tickets: 1 });
    expect(retried.status).toBe(201);
    const state = db.prepare('SELECT seats_available, seat_capacity FROM events WHERE id = ?').get(eventId);
    expect(state).toEqual({ seats_available: 3, seat_capacity: 5 });
    db.close();
    context.reopen();
  });
});

function runWorker(file: string, data: Record<string, unknown> & { lock: LockMode }): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, { execArgv: ['--import', 'tsx'], workerData: data });
    let outcome: Outcome = { ok: false, message: 'Worker ended without a result' };
    worker.on('message', (message: Outcome) => {
      outcome = message;
    });
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code === 0) resolve(outcome);
      else reject(new Error(`worker exited with code ${code}`));
    });
  });
}

async function waitFor(condition: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for workers to start');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
