import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, futureEvent, insertUser, login, type TestContext } from './helpers';

describe('bookings', () => {
  let context: TestContext;
  let admin: string;
  let ada: string;
  let grace: string;

  afterEach(() => context?.close());

  async function setup(seats = 10, price = 25): Promise<number> {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    insertUser(context.db, { email: 'grace@example.com', password: 'password1', name: 'Grace', role: 'user' });
    admin = await login(context.app, 'admin@example.com', 'password1');
    ada = await login(context.app, 'ada@example.com', 'password1');
    grace = await login(context.app, 'grace@example.com', 'password1');
    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...futureEvent, ticketPrice: price, seatsAvailable: seats });
    expect(created.status).toBe(201);
    return created.body.event.id as number;
  }

  it.each(['pessimistic', 'optimistic'] as const)(
    'books with %s locking, stores the charged total, and decreases seats',
    async (lock) => {
      const eventId = await setup();
      const booked = await request(context.app)
        .post(`/api/events/${eventId}/book`)
        .query({ lock })
        .set('Authorization', `Bearer ${ada}`)
        .send({ tickets: 2 });

      expect(booked.status).toBe(201);
      expect(booked.body.booking).toMatchObject({
        tickets: 2,
        unitPrice: 25,
        totalPrice: 50,
        status: 'confirmed',
        event: { eventCode: 'JAZZ-01', seatsAvailable: 8 },
      });
      expect(booked.body.booking.bookedAt).toBe('2026-06-01T12:00:00.000Z');

      const mine = await request(context.app).get('/api/bookings/me').set('Authorization', `Bearer ${ada}`);
      expect(mine.body.bookings).toHaveLength(1);
      const other = await request(context.app).get('/api/bookings/me').set('Authorization', `Bearer ${grace}`);
      expect(other.body.bookings).toHaveLength(0);
    },
  );

  it('rejects invalid ticket counts and leaves seats unchanged', async () => {
    const eventId = await setup(5);
    for (const tickets of [0, 1.5, -3, 6]) {
      const response = await request(context.app)
        .post(`/api/events/${eventId}/book`)
        .set('Authorization', `Bearer ${ada}`)
        .send({ tickets });
      expect(response.status).toBe(400);
      expect(response.body.error).toMatch(/Tickets must be a whole number|Not enough seats/);
    }

    const listed = await request(context.app).get('/api/events').set('Authorization', `Bearer ${ada}`);
    expect(listed.body.events[0].seatsAvailable).toBe(5);
    const mine = await request(context.app).get('/api/bookings/me').set('Authorization', `Bearer ${ada}`);
    expect(mine.body.bookings).toHaveLength(0);
  });

  it('refuses a booking once the event has started', async () => {
    const eventId = await setup();
    context.clock.set('2026-07-01T18:00:00.000Z');
    const response = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${ada}`)
      .send({ tickets: 1 });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/already started/);

    const listed = await request(context.app).get('/api/bookings/me').set('Authorization', `Bearer ${ada}`);
    expect(listed.body.bookings).toHaveLength(0);
  });

  it('keeps the price from booking time after the event price changes', async () => {
    const eventId = await setup(10, 19.99);
    const booked = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${ada}`)
      .send({ tickets: 2 });
    expect(booked.body.booking.unitPrice).toBe(19.99);
    expect(booked.body.booking.totalPrice).toBe(39.98);

    await request(context.app)
      .put(`/api/events/${eventId}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ ticketPrice: 40 });

    const mine = await request(context.app).get('/api/bookings/me').set('Authorization', `Bearer ${ada}`);
    expect(mine.body.bookings[0].totalPrice).toBe(39.98);
  });

  it('lets only the owner cancel before the event, and only once', async () => {
    const eventId = await setup(5);
    const booked = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${ada}`)
      .send({ tickets: 2 });
    const bookingId = booked.body.booking.id as number;

    const stranger = await request(context.app)
      .post(`/api/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${grace}`);
    expect(stranger.status).toBe(403);
    expect(stranger.body.error).toMatch(/Only the user who made this booking/);

    const cancelled = await request(context.app)
      .post(`/api/bookings/${bookingId}/cancel`)
      .query({ lock: 'optimistic' })
      .set('Authorization', `Bearer ${ada}`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.booking.status).toBe('cancelled');
    expect(cancelled.body.booking.event.seatsAvailable).toBe(5);

    const again = await request(context.app)
      .post(`/api/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${ada}`);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already been cancelled/);

    const listed = await request(context.app).get('/api/events').set('Authorization', `Bearer ${ada}`);
    expect(listed.body.events[0].seatsAvailable).toBe(5);
  });

  it('refuses cancellation after the event starts and does not return the seats', async () => {
    const eventId = await setup(5);
    const booked = await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${ada}`)
      .send({ tickets: 2 });
    context.clock.set('2026-07-01T18:00:01.000Z');

    const response = await request(context.app)
      .post(`/api/bookings/${booked.body.booking.id}/cancel`)
      .set('Authorization', `Bearer ${ada}`);
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/before the event starts/);

    context.clock.set('2026-06-01T12:00:00.000Z');
    const listed = await request(context.app).get('/api/events').set('Authorization', `Bearer ${ada}`);
    expect(listed.body.events[0].seatsAvailable).toBe(3);
    expect(listed.body.events[0].startsAt > '2026-06-01T12:00:00.000Z').toBe(true);
  });

  it('lets an admin add seats and keeps a normal user from doing so', async () => {
    const eventId = await setup(5);
    const forbidden = await request(context.app)
      .post(`/api/events/${eventId}/add-seats`)
      .set('Authorization', `Bearer ${ada}`)
      .send({ seats: 10 });
    expect(forbidden.status).toBe(403);

    const added = await request(context.app)
      .post(`/api/events/${eventId}/add-seats`)
      .query({ lock: 'optimistic' })
      .set('Authorization', `Bearer ${admin}`)
      .send({ seats: 10 });
    expect(added.status).toBe(200);
    expect(added.body.event.seatsAvailable).toBe(15);

    const invalid = await request(context.app)
      .post(`/api/events/${eventId}/add-seats`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ seats: 0 });
    expect(invalid.status).toBe(400);
    const listed = await request(context.app).get('/api/events').set('Authorization', `Bearer ${ada}`);
    expect(listed.body.events[0].seatsAvailable).toBe(15);
  });

  it('refuses to delete an event that already has a booking', async () => {
    const eventId = await setup();
    await request(context.app)
      .post(`/api/events/${eventId}/book`)
      .set('Authorization', `Bearer ${ada}`)
      .send({ tickets: 1 });
    const removed = await request(context.app)
      .delete(`/api/events/${eventId}`)
      .set('Authorization', `Bearer ${admin}`);
    expect(removed.status).toBe(409);
    expect(removed.body.error).toMatch(/has bookings/);
  });
});
