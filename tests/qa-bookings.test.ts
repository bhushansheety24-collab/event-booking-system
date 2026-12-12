import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, futureEvent, insertUser, login, type TestContext } from './helpers';

/** QA audit: booking rules, idempotency edge cases, and cancellation beyond the original suites. */
describe('QA: bookings, idempotency, and cancellation', () => {
  let context: TestContext;
  let admin: string;
  let ada: string;
  let grace: string;
  let adaId: number;

  afterEach(() => context?.close());

  async function setup(seats = 10, price = 25): Promise<number> {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    adaId = insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    insertUser(context.db, { email: 'grace@example.com', password: 'password1', name: 'Grace', role: 'user' });
    admin = await login(context.app, 'admin@example.com', 'password1');
    ada = await login(context.app, 'ada@example.com', 'password1');
    grace = await login(context.app, 'grace@example.com', 'password1');
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, seatsAvailable: seats, ticketPrice: price });
    expect(created.status).toBe(201);
    return created.body.event.id as number;
  }

  function book(eventId: number, token: string, body: unknown, key?: string, lock?: string) {
    let call = request(context.app).post(`/api/events/${eventId}/book`).set('Authorization', `Bearer ${token}`);
    if (key !== undefined) call = call.set('Idempotency-Key', key);
    if (lock) call = call.query({ lock });
    return call.send(body as object);
  }

  function seats(eventId: number): { seats_available: number; seat_capacity: number; version: number } {
    return context.db.prepare('SELECT seats_available, seat_capacity, version FROM events WHERE id = ?').get(eventId) as {
      seats_available: number; seat_capacity: number; version: number;
    };
  }

  function bookingCount(eventId: number): number {
    return Number((context.db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE event_id = ?').get(eventId) as { n: number }).n);
  }

  // ---- Booking ----

  it('BKG-01 rejects a missing, null, string, or non-object tickets value', async () => {
    const eventId = await setup();
    for (const body of [{}, { tickets: null }, { tickets: '2' }, { tickets: true }]) {
      const response = await book(eventId, ada, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error).toMatch(/Tickets must be a whole number of at least 1/);
    }
    expect(seats(eventId).seats_available).toBe(10);
    expect(bookingCount(eventId)).toBe(0);
  });

  it('BKG-02 calculates the total in cents without floating-point drift', async () => {
    const eventId = await setup(10, 19.99);
    const response = await book(eventId, ada, { tickets: 3 });
    expect(response.status).toBe(201);
    expect(response.body.booking.unitPrice).toBe(19.99);
    expect(response.body.booking.totalPrice).toBe(59.97);
    const row = context.db.prepare('SELECT unit_price_cents, total_price_cents FROM bookings WHERE id = ?').get(response.body.booking.id);
    expect(row).toEqual({ unit_price_cents: 1999, total_price_cents: 5997 });
  });

  it('BKG-03 books the exact number of remaining seats, then reports sold out', async () => {
    const eventId = await setup(4);
    const all = await book(eventId, ada, { tickets: 4 });
    expect(all.status).toBe(201);
    expect(all.body.booking.event.seatsAvailable).toBe(0);
    const soldOut = await book(eventId, grace, { tickets: 1 });
    expect(soldOut.status).toBe(400);
    expect(soldOut.body.error).toBe('Not enough seats available. Requested 1 but only 0 remain.');
    expect(seats(eventId).seats_available).toBe(0);
  });

  it('BKG-04 rejects more tickets than remain with both lock modes and keeps seats unchanged', async () => {
    const eventId = await setup(3);
    for (const lock of ['pessimistic', 'optimistic']) {
      const response = await book(eventId, ada, { tickets: 4 }, undefined, lock);
      expect(response.status, lock).toBe(400);
      expect(response.body.error).toMatch(/Requested 4 but only 3 remain/);
    }
    expect(seats(eventId)).toMatchObject({ seats_available: 3, version: 1 });
  });

  it('BKG-05 refuses a booking for a started event with the optimistic lock as well', async () => {
    const eventId = await setup();
    context.clock.set('2026-07-01T18:00:00.000Z');
    const response = await book(eventId, ada, { tickets: 1 }, undefined, 'optimistic');
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/already started/);
    expect(bookingCount(eventId)).toBe(0);
  });

  it('BKG-06 records the booking against the user in the token and nobody else', async () => {
    const eventId = await setup();
    const response = await book(eventId, ada, { tickets: 2, userId: 999 });
    expect(response.status).toBe(201);
    expect(response.body.booking.userId).toBe(adaId);
    const row = context.db.prepare('SELECT user_id FROM bookings WHERE id = ?').get(response.body.booking.id) as { user_id: number };
    expect(row.user_id).toBe(adaId);
    const graceList = await request(context.app).get('/api/bookings/me').set('Authorization', `Bearer ${grace}`);
    expect(graceList.body.bookings).toEqual([]);
  });

  it('BKG-07 lists my bookings newest first with the event summary and booking fields', async () => {
    const eventId = await setup();
    const first = await book(eventId, ada, { tickets: 1 });
    context.clock.set('2026-06-02T12:00:00.000Z');
    const second = await book(eventId, ada, { tickets: 2 });
    const mine = await request(context.app).get('/api/bookings/me').set('Authorization', `Bearer ${ada}`);
    expect(mine.status).toBe(200);
    expect(mine.body.bookings.map((booking: { id: number }) => booking.id)).toEqual([second.body.booking.id, first.body.booking.id]);
    expect(mine.body.bookings[0]).toMatchObject({
      tickets: 2, status: 'confirmed', cancelledAt: null, totalPrice: 50,
      event: { eventCode: 'JAZZ-01', name: 'Jazz Night', venue: 'Town Hall', seatsAvailable: 7 },
    });
  });

  it('BKG-08 keeps the unit price snapshot for a replayed booking after the price changes', async () => {
    const eventId = await setup(10, 25);
    const first = await book(eventId, ada, { tickets: 2 }, 'snap-1');
    await request(context.app).put(`/api/events/${eventId}`).set('Authorization', `Bearer ${admin}`).send({ ticketPrice: 99 });
    const replay = await book(eventId, ada, { tickets: 2 }, 'snap-1');
    expect(replay.status).toBe(200);
    expect(replay.body.booking).toMatchObject({ id: first.body.booking.id, unitPrice: 25, totalPrice: 50 });
    const fresh = await book(eventId, ada, { tickets: 1 });
    expect(fresh.body.booking.unitPrice).toBe(99);
  });

  // ---- Idempotency ----

  it('IDEM-01 rejects a blank or over-long Idempotency-Key without booking', async () => {
    const eventId = await setup();
    for (const key of ['   ', 'k'.repeat(256)]) {
      const response = await book(eventId, ada, { tickets: 1 }, key);
      expect(response.status).toBe(400);
      expect(response.body.error).toMatch(/Idempotency-Key must be between 1 and 255 characters/);
    }
    expect((await book(eventId, ada, { tickets: 1 }, 'k'.repeat(255))).status).toBe(201);
    expect(bookingCount(eventId)).toBe(1);
  });

  it('IDEM-02 returns 409 when a key is reused for a different event', async () => {
    const eventId = await setup();
    const other = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, eventCode: 'OTHER-1' });
    expect((await book(eventId, ada, { tickets: 1 }, 'trip')).status).toBe(201);
    const conflict = await book(other.body.event.id, ada, { tickets: 1 }, 'trip');
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toMatch(/different booking request/);
    expect(bookingCount(other.body.event.id)).toBe(0);
  });

  it('IDEM-03 replays the original booking with the optimistic lock too', async () => {
    const eventId = await setup(5);
    const first = await book(eventId, ada, { tickets: 2 }, 'opt-key', 'optimistic');
    const again = await book(eventId, ada, { tickets: 2 }, 'opt-key', 'optimistic');
    const conflict = await book(eventId, ada, { tickets: 3 }, 'opt-key', 'optimistic');
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.booking.id).toBe(first.body.booking.id);
    expect(conflict.status).toBe(409);
    expect(seats(eventId).seats_available).toBe(3);
    expect(bookingCount(eventId)).toBe(1);
  });

  it('IDEM-04 replays the stored booking even after the event has sold out', async () => {
    const eventId = await setup(2);
    const first = await book(eventId, ada, { tickets: 2 }, 'last-two');
    expect(seats(eventId).seats_available).toBe(0);
    const replay = await book(eventId, ada, { tickets: 2 }, 'last-two');
    expect(replay.status).toBe(200);
    expect(replay.body.booking.id).toBe(first.body.booking.id);
  });

  it('IDEM-05 replays the cancelled booking instead of booking again after cancellation', async () => {
    const eventId = await setup(5);
    const first = await book(eventId, ada, { tickets: 2 }, 'cancel-then-retry');
    await request(context.app).post(`/api/bookings/${first.body.booking.id}/cancel`).set('Authorization', `Bearer ${ada}`);
    const replay = await book(eventId, ada, { tickets: 2 }, 'cancel-then-retry');
    expect(replay.status).toBe(200);
    expect(replay.body.booking).toMatchObject({ id: first.body.booking.id, status: 'cancelled' });
    expect(seats(eventId).seats_available).toBe(5);
    expect(bookingCount(eventId)).toBe(1);
  });

  it('IDEM-06 does not store a key when the booking itself fails, so the key can be used later', async () => {
    const eventId = await setup(1);
    const tooMany = await book(eventId, ada, { tickets: 2 }, 'retry-key');
    expect(tooMany.status).toBe(400);
    const keys = context.db.prepare('SELECT COUNT(*) AS n FROM idempotency_keys').get() as { n: number };
    expect(Number(keys.n)).toBe(0);
    const ok = await book(eventId, ada, { tickets: 1 }, 'retry-key');
    expect(ok.status).toBe(201);
  });

  it('IDEM-07 replays many sequential repeats without creating more bookings', async () => {
    const eventId = await setup(10);
    const statuses: number[] = [];
    for (let i = 0; i < 10; i += 1) statuses.push((await book(eventId, ada, { tickets: 1 }, 'tap-tap-tap')).status);
    expect(statuses[0]).toBe(201);
    expect(statuses.slice(1).every((status) => status === 200)).toBe(true);
    expect(bookingCount(eventId)).toBe(1);
    expect(seats(eventId).seats_available).toBe(9);
  });

  // ---- Cancellation ----

  it('CAN-01 returns 404 when cancelling a booking that does not exist', async () => {
    await setup();
    const response = await request(context.app).post('/api/bookings/777/cancel').set('Authorization', `Bearer ${ada}`);
    expect(response.status).toBe(404);
    expect(response.body.error).toBe('Booking not found');
  });

  it('CAN-02 forbids an admin from cancelling another user\'s booking and leaves it confirmed', async () => {
    const eventId = await setup(5);
    const booked = await book(eventId, ada, { tickets: 2 });
    const response = await request(context.app).post(`/api/bookings/${booked.body.booking.id}/cancel`).set('Authorization', `Bearer ${admin}`);
    expect(response.status).toBe(403);
    const row = context.db.prepare('SELECT status, cancelled_at FROM bookings WHERE id = ?').get(booked.body.booking.id);
    expect(row).toEqual({ status: 'confirmed', cancelled_at: null });
    expect(seats(eventId).seats_available).toBe(3);
  });

  it.each(['pessimistic', 'optimistic'] as const)(
    'CAN-03 restores exactly the cancelled ticket count and stamps cancelledAt (%s)',
    async (lock) => {
      const eventId = await setup(10);
      const a = await book(eventId, ada, { tickets: 3 });
      await book(eventId, grace, { tickets: 4 });
      expect(seats(eventId).seats_available).toBe(3);
      context.clock.set('2026-06-10T09:30:00.000Z');
      const cancelled = await request(context.app)
        .post(`/api/bookings/${a.body.booking.id}/cancel`)
        .query({ lock })
        .set('Authorization', `Bearer ${ada}`);
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.booking).toMatchObject({ status: 'cancelled', cancelledAt: '2026-06-10T09:30:00.000Z', tickets: 3 });
      expect(seats(eventId)).toMatchObject({ seats_available: 6, seat_capacity: 10 });
    },
  );

  it('CAN-04 does not change seats or status when a second cancel is refused', async () => {
    const eventId = await setup(5);
    const booked = await book(eventId, ada, { tickets: 2 });
    await request(context.app).post(`/api/bookings/${booked.body.booking.id}/cancel`).set('Authorization', `Bearer ${ada}`);
    const before = seats(eventId);
    for (const lock of ['pessimistic', 'optimistic']) {
      const again = await request(context.app)
        .post(`/api/bookings/${booked.body.booking.id}/cancel`)
        .query({ lock })
        .set('Authorization', `Bearer ${ada}`);
      expect(again.status).toBe(409);
    }
    expect(seats(eventId)).toEqual(before);
  });

  it('CAN-05 lets released seats be sold again up to capacity and no further', async () => {
    const eventId = await setup(2);
    const booked = await book(eventId, ada, { tickets: 2 });
    await request(context.app).post(`/api/bookings/${booked.body.booking.id}/cancel`).set('Authorization', `Bearer ${ada}`);
    expect((await book(eventId, grace, { tickets: 2 })).status).toBe(201);
    expect((await book(eventId, grace, { tickets: 1 })).status).toBe(400);
    const sold = context.db.prepare(
      "SELECT COALESCE(SUM(tickets), 0) AS sold FROM bookings WHERE event_id = ? AND status = 'confirmed'",
    ).get(eventId) as { sold: number };
    expect(Number(sold.sold)).toBe(2);
    expect(seats(eventId)).toMatchObject({ seats_available: 0, seat_capacity: 2 });
  });
});
