import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, futureEvent, insertUser, login, type TestContext } from './helpers';

const holdWorker = fileURLToPath(new URL('./workers/hold-lock-worker.ts', import.meta.url));
const bookWorker = fileURLToPath(new URL('./workers/book-worker.ts', import.meta.url));

describe('durability and lock timeout', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  it('stores the database in full synchronous mode', () => {
    context = createTestContext();
    const row = context.db.prepare('PRAGMA synchronous').get() as { synchronous: number };
    expect(row.synchronous).toBe(2);
  });

  it('returns 503 when a pessimistic booking cannot acquire the write lock in time', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const created = await requestEvent(admin);
    const eventId = created;
    const userId = context.db.prepare("SELECT id FROM users WHERE email = 'ada@example.com'").get() as { id: number };
    const databasePath = context.databasePath;
    context.release();

    const holder = startHolder(databasePath);
    await holder.locked;
    const attempt = await startBooker(databasePath, userId.id, eventId);
    holder.release();
    await holder.done;

    expect(attempt.ok).toBe(false);
    expect(attempt.message).toMatch(/another booking is in progress/);
    const db = context.reopen();
    const seats = db.prepare('SELECT seats_available FROM events WHERE id = ?').get(eventId) as { seats_available: number };
    const rows = db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE event_id = ?').get(eventId) as { n: number };
    expect(seats.seats_available).toBe(1);
    expect(Number(rows.n)).toBe(0);
  });

  async function requestEvent(adminToken: string): Promise<number> {
    const request = (await import('supertest')).default;
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...futureEvent, seatsAvailable: 1 });
    expect(created.status).toBe(201);
    return created.body.event.id as number;
  }
});

function startHolder(databasePath: string): { locked: Promise<void>; done: Promise<void>; release: () => void } {
  const releaseGate = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(holdWorker, {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, SQLITE_BUSY_TIMEOUT_MS: '300' },
    workerData: { databasePath, release: releaseGate.buffer },
  });
  const locked = new Promise<void>((resolve, reject) => {
    worker.once('message', () => resolve());
    worker.once('error', reject);
  });
  const done = new Promise<void>((resolve, reject) => {
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`holder exited ${code}`));
    });
  });
  return {
    locked,
    done,
    release() {
      Atomics.store(releaseGate, 0, 1);
      Atomics.notify(releaseGate, 0);
    },
  };
}

function startBooker(databasePath: string, userId: number, eventId: number): Promise<{ ok: boolean; message?: string }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(bookWorker, {
      execArgv: ['--import', 'tsx'],
      env: { ...process.env, SQLITE_BUSY_TIMEOUT_MS: '300' },
      workerData: {
        databasePath,
        userId,
        eventId,
        tickets: 1,
        lock: 'pessimistic',
        now: '2026-06-01T12:00:00.000Z',
        raceDelayMs: 0,
      },
    });
    let attempt: { ok: boolean; message?: string } = { ok: false, message: 'missing result' };
    worker.on('message', (message) => {
      attempt = message;
    });
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code === 0) resolve(attempt);
      else reject(new Error(`booker exited ${code}`));
    });
  });
}
