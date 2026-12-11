import { Worker } from 'node:worker_threads';
import request from 'supertest';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, futureEvent, insertUser, login, type TestContext } from './helpers';

const workerFile = fileURLToPath(new URL('./workers/book-worker.ts', import.meta.url));

describe('idempotency keys', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  async function setup(): Promise<{ token: string; other: string; eventId: number; userId: number }> {
    context = createTestContext();
    const userId = insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    insertUser(context.db, { email: 'grace@example.com', password: 'password1', name: 'Grace', role: 'user' });
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    const token = await login(context.app, 'ada@example.com', 'password1');
    const other = await login(context.app, 'grace@example.com', 'password1');
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, seatsAvailable: 5 });
    return { token, other, eventId: created.body.event.id as number, userId };
  }

  it('returns the original booking when the same key and details are repeated', async () => {
    const { token, eventId } = await setup();
    const first = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'book-jazz-2')
      .send({ tickets: 2 });
    const second = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'book-jazz-2')
      .send({ tickets: 2 });

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.booking.id).toBe(first.body.booking.id);
    expect(second.body.booking.totalPrice).toBe(first.body.booking.totalPrice);

    const rows = context.db.prepare(
      `SELECT COUNT(*) AS n FROM bookings WHERE event_id = ? AND status = 'confirmed'`,
    ).get(eventId) as { n: number };
    const seats = context.db.prepare('SELECT seats_available FROM events WHERE id = ?').get(eventId) as { seats_available: number };
    const keys = context.db.prepare('SELECT COUNT(*) AS n FROM idempotency_keys').get() as { n: number };
    expect(Number(rows.n)).toBe(1);
    expect(seats.seats_available).toBe(3);
    expect(Number(keys.n)).toBe(1);
  });

  it('returns 409 when the same key is reused with different booking details', async () => {
    const { token, eventId } = await setup();
    const first = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'book-jazz')
      .send({ tickets: 1 });
    expect(first.status).toBe(201);

    const conflict = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'book-jazz')
      .send({ tickets: 2 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toMatch(/different booking request/);

    const seats = context.db.prepare('SELECT seats_available FROM events WHERE id = ?').get(eventId) as { seats_available: number };
    const rows = context.db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE event_id = ?').get(eventId) as { n: number };
    expect(seats.seats_available).toBe(4);
    expect(Number(rows.n)).toBe(1);
  });

  it('keeps one booking when two requests share a key at the same time', async () => {
    const { eventId, userId } = await setup();
    const databasePath = context.databasePath;
    context.release();

    const attempts = await Promise.all([1, 2].map(() => runBook({
      databasePath,
      userId,
      eventId,
      idempotencyKey: 'same-key',
    })));

    const db = context.reopen();
    expect(attempts.every((attempt) => attempt.ok)).toBe(true);
    expect(new Set(attempts.map((attempt) => attempt.bookingId)).size).toBe(1);
    const rows = db.prepare(
      `SELECT COUNT(*) AS n FROM bookings WHERE event_id = ? AND status = 'confirmed'`,
    ).get(eventId) as { n: number };
    const seats = db.prepare('SELECT seats_available FROM events WHERE id = ?').get(eventId) as { seats_available: number };
    expect(Number(rows.n)).toBe(1);
    expect(seats.seats_available).toBe(4);
  });

  it('lets two users use the same key text for their own bookings', async () => {
    const { token, other, eventId } = await setup();
    const ada = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'shared-text')
      .send({ tickets: 1 });
    const grace = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${other}`)
      .set('Idempotency-Key', 'shared-text')
      .send({ tickets: 1 });
    expect(ada.status).toBe(201);
    expect(grace.status).toBe(201);
    expect(ada.body.booking.id).not.toBe(grace.body.booking.id);
    const seats = context.db.prepare('SELECT seats_available FROM events WHERE id = ?').get(eventId) as { seats_available: number };
    expect(seats.seats_available).toBe(3);
  });

  it('still creates a booking when no idempotency key is sent', async () => {
    const { token, eventId } = await setup();
    const first = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tickets: 1 });
    const second = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${token}`)
      .send({ tickets: 1 });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.booking.id).not.toBe(second.body.booking.id);
  });
});

function runBook(input: {
  databasePath: string;
  userId: number;
  eventId: number;
  idempotencyKey: string;
}): Promise<{ ok: boolean; bookingId?: number; message?: string }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, {
      execArgv: ['--import', 'tsx'],
      workerData: {
        ...input,
        tickets: 1,
        lock: 'pessimistic',
        now: '2026-06-01T12:00:00.000Z',
        raceDelayMs: 200,
      },
    });
    let attempt: { ok: boolean; bookingId?: number; message?: string } = { ok: false, message: 'missing result' };
    worker.on('message', (message) => {
      attempt = message;
    });
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code === 0) resolve(attempt);
      else reject(new Error(`worker exited ${code}`));
    });
  });
}
