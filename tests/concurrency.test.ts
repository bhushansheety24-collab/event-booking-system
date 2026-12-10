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
    const userIds = Array.from({ length: buyers }, (_, index) => insertUser(context.db, {
      email: `buyer${index}@example.com`,
      password: 'password1',
      name: `Buyer ${index}`,
      role: 'user',
    }));
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, seatsAvailable: seats, ticketPrice: 10 });
    expect(created.status).toBe(201);
    return { eventId: created.body.event.id as number, userIds };
  }

  async function race(lock: LockMode, seats: number, buyers: number): Promise<void> {
    const { eventId, userIds } = await armEvent(seats, buyers);
    const databasePath = context.databasePath;
    context.release();

    const attempts = await Promise.all(userIds.map((userId) => bookInWorker({
      databasePath,
      userId,
      eventId,
      lock,
    })));

    const db = context.reopen();
    const event = db.prepare('SELECT seats_available FROM events WHERE id = ?').get(eventId) as { seats_available: number };
    const sold = db.prepare(
      `SELECT COALESCE(SUM(tickets), 0) AS sold FROM bookings WHERE event_id = ? AND status = 'confirmed'`,
    ).get(eventId) as { sold: number };

    const successes = attempts.filter((attempt) => attempt.ok);
    expect(successes).toHaveLength(seats);
    expect(sold.sold).toBe(seats);
    expect(event.seats_available).toBe(0);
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
});

function bookInWorker(input: {
  databasePath: string;
  userId: number;
  eventId: number;
  lock: LockMode;
}): Promise<Attempt> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, {
      execArgv: ['--import', 'tsx'],
      workerData: {
        ...input,
        tickets: 1,
        now: '2026-06-01T12:00:00.000Z',
        raceDelayMs: 200,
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
