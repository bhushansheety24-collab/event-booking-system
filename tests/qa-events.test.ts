import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, futureEvent, insertUser, login, type TestContext } from './helpers';

/** QA audit: event validation, lookup, search, update, and delete beyond tests/events.test.ts. */
describe('QA: event management', () => {
  let context: TestContext;
  let admin: string;
  let user: string;

  afterEach(() => context?.close());

  async function setup(): Promise<void> {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    admin = await login(context.app, 'admin@example.com', 'password1');
    user = await login(context.app, 'ada@example.com', 'password1');
  }

  function create(body: object) {
    return request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send(body);
  }

  function eventCount(): number {
    return Number((context.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n);
  }

  it('EVT-01 rejects negative, fractional, and non-numeric seat capacity', async () => {
    await setup();
    for (const seatsAvailable of [-1, 2.5, '10', null]) {
      const response = await create({ ...futureEvent, seatsAvailable });
      expect(response.status, String(seatsAvailable)).toBe(400);
      expect(response.body.error).toMatch(/Seats available must be a whole number of at least 0/);
    }
    expect(eventCount()).toBe(0);
  });

  it('EVT-02 accepts zero seat capacity and refuses every booking for it', async () => {
    await setup();
    const created = await create({ ...futureEvent, seatsAvailable: 0 });
    expect(created.status).toBe(201);
    expect(created.body.event.seatsAvailable).toBe(0);
    const booked = await request(context.app)
      .post(`/api/events/${created.body.event.id}/book`)
      .set('Authorization', `Bearer ${user}`)
      .send({ tickets: 1 });
    expect(booked.status).toBe(400);
    expect(booked.body.error).toMatch(/only 0 remain/);
  });

  it('EVT-03 rejects an unparseable event date', async () => {
    await setup();
    for (const startsAt of ['not-a-date', '2026-13-45T25:61:00Z', '']) {
      const response = await create({ ...futureEvent, startsAt });
      expect(response.status, startsAt).toBe(400);
    }
    expect(eventCount()).toBe(0);
  });

  // Known defect DEF-05: JavaScript's lenient Date parser turns "1" into 2001-01-01.
  it.fails('EVT-04 [DEF-05] rejects an ambiguous non-ISO event date such as "1"', async () => {
    await setup();
    const response = await create({ ...futureEvent, startsAt: '1' });
    expect(response.status).toBe(400);
  });

  it('EVT-05 stores the event time normalised to UTC ISO-8601', async () => {
    await setup();
    const response = await create({ ...futureEvent, startsAt: '2026-07-01T23:30:00+05:30' });
    expect(response.status).toBe(201);
    expect(response.body.event.startsAt).toBe('2026-07-01T18:00:00.000Z');
  });

  it('EVT-06 rejects each missing required field', async () => {
    await setup();
    for (const field of Object.keys(futureEvent) as Array<keyof typeof futureEvent>) {
      const body: Record<string, unknown> = { ...futureEvent };
      delete body[field];
      const response = await create(body);
      expect(response.status, field).toBe(400);
    }
    expect(eventCount()).toBe(0);
  });

  it('EVT-07 enforces event code format and name and venue length limits', async () => {
    await setup();
    const bad = [
      { eventCode: '-starts-with-dash' },
      { eventCode: 'has space' },
      { eventCode: 'x'.repeat(41) },
      { name: 'n'.repeat(121) },
      { venue: 'v'.repeat(161) },
      { name: '   ' },
    ];
    for (const patch of bad) {
      expect((await create({ ...futureEvent, ...patch })).status, JSON.stringify(patch).slice(0, 40)).toBe(400);
    }
    expect((await create({ ...futureEvent, eventCode: 'A_b-9', name: 'n'.repeat(120), venue: 'v'.repeat(160) })).status).toBe(201);
  });

  it('EVT-08 validates ticket price: non-negative, at most two decimals, within the maximum', async () => {
    await setup();
    for (const ticketPrice of [-0.01, 10.005, 1_000_001, '25']) {
      expect((await create({ ...futureEvent, ticketPrice })).status, String(ticketPrice)).toBe(400);
    }
    const free = await create({ ...futureEvent, eventCode: 'FREE-1', ticketPrice: 0 });
    expect(free.status).toBe(201);
    expect(free.body.event.ticketPrice).toBe(0);
    const cents = await create({ ...futureEvent, eventCode: 'CENTS-1', ticketPrice: 0.1 });
    expect(cents.body.event.ticketPrice).toBe(0.1);
    const row = context.db.prepare("SELECT ticket_price_cents FROM events WHERE event_code = 'CENTS-1'").get() as { ticket_price_cents: number };
    expect(row.ticket_price_cents).toBe(10);
  });

  // Known defect DEF-06: there is no upper bound, so 1e300 is accepted and stored as a REAL.
  it.fails('EVT-09 [DEF-06] rejects an unrealistically large seat capacity', async () => {
    await setup();
    const response = await create({ ...futureEvent, seatsAvailable: 1e300 });
    expect(response.status).toBe(400);
  });

  it('EVT-10 lists upcoming events ordered by start time, excluding started events', async () => {
    await setup();
    await create({ ...futureEvent, eventCode: 'LATE', startsAt: '2026-09-01T00:00:00.000Z' });
    await create({ ...futureEvent, eventCode: 'SOON', startsAt: '2026-06-02T00:00:00.000Z' });
    await create({ ...futureEvent, eventCode: 'NOW', startsAt: '2026-06-01T12:00:00.000Z' });
    await create({ ...futureEvent, eventCode: 'PAST', startsAt: '2026-05-01T00:00:00.000Z' });
    const list = await request(context.app).get('/api/events').set('Authorization', `Bearer ${user}`);
    expect(list.status).toBe(200);
    expect(list.body.events.map((event: { eventCode: string }) => event.eventCode)).toEqual(['SOON', 'LATE']);
    expect(Object.keys(list.body.events[0]).sort()).toEqual([
      'category', 'createdAt', 'eventCode', 'id', 'name', 'seatsAvailable', 'startsAt', 'ticketPrice', 'updatedAt', 'venue', 'version',
    ]);
  });

  it('EVT-11 returns an empty list when there are no upcoming events', async () => {
    await setup();
    const list = await request(context.app).get('/api/events').set('Authorization', `Bearer ${user}`);
    expect(list.status).toBe(200);
    expect(list.body).toEqual({ events: [] });
  });

  it('EVT-12 finds one event by code through search with from=1970-01-01 (how the event page loads it)', async () => {
    await setup();
    await create(futureEvent);
    await create({ ...futureEvent, eventCode: 'OLD-1', startsAt: '2026-05-01T00:00:00.000Z' });
    const all = await request(context.app).get('/api/events/search').query({ from: '1970-01-01' }).set('Authorization', `Bearer ${user}`);
    expect(all.body.events.map((event: { eventCode: string }) => event.eventCode)).toEqual(['OLD-1', 'JAZZ-01']);
    const defaultSearch = await request(context.app).get('/api/events/search').set('Authorization', `Bearer ${user}`);
    expect(defaultSearch.body.events.map((event: { eventCode: string }) => event.eventCode)).toEqual(['JAZZ-01']);
  });

  it('EVT-13 search is case-insensitive and treats % and _ literally', async () => {
    await setup();
    await create({ ...futureEvent, eventCode: 'P1', name: '100% Live' });
    await create({ ...futureEvent, eventCode: 'P2', name: '1000 Live' });
    await create({ ...futureEvent, eventCode: 'P3', name: 'snake_case talk', category: 'conference' });
    await create({ ...futureEvent, eventCode: 'P4', name: 'snakeXcase talk', category: 'conference' });
    const percent = await request(context.app).get('/api/events/search').query({ name: '100%' }).set('Authorization', `Bearer ${user}`);
    expect(percent.body.events.map((event: { eventCode: string }) => event.eventCode)).toEqual(['P1']);
    const underscore = await request(context.app).get('/api/events/search').query({ name: 'snake_case' }).set('Authorization', `Bearer ${user}`);
    expect(underscore.body.events.map((event: { eventCode: string }) => event.eventCode)).toEqual(['P3']);
    const upper = await request(context.app).get('/api/events/search').query({ name: 'LIVE', category: 'CONCERT' }).set('Authorization', `Bearer ${user}`);
    expect(upper.body.events).toHaveLength(2);
  });

  it('EVT-14 rejects invalid search parameters with 400', async () => {
    await setup();
    const bad = [
      { minPrice: 'cheap' },
      { minPrice: '-1' },
      { minPrice: '50', maxPrice: '10' },
      { from: 'garbage' },
      { to: 'garbage' },
      { name: '' },
    ];
    for (const query of bad) {
      const response = await request(context.app).get('/api/events/search').query(query).set('Authorization', `Bearer ${user}`);
      expect(response.status, JSON.stringify(query)).toBe(400);
      expect(typeof response.body.error).toBe('string');
    }
    const repeated = await request(context.app).get('/api/events/search?name=a&name=b').set('Authorization', `Bearer ${user}`);
    expect(repeated.status).toBe(400);
  });

  it('EVT-15 returns an empty result for a search with no matches', async () => {
    await setup();
    await create(futureEvent);
    const response = await request(context.app).get('/api/events/search').query({ name: 'zzz' }).set('Authorization', `Bearer ${user}`);
    expect(response.status).toBe(200);
    expect(response.body.events).toEqual([]);
  });

  it('EVT-16 returns 404 when updating or deleting an event that does not exist', async () => {
    await setup();
    const update = await request(context.app).put('/api/events/4242').set('Authorization', `Bearer ${admin}`).send({ name: 'Ghost' });
    expect(update.status).toBe(404);
    expect(update.body.error).toBe('Event not found');
    const remove = await request(context.app).delete('/api/events/4242').set('Authorization', `Bearer ${admin}`);
    expect(remove.status).toBe(404);
    const book = await request(context.app).post('/api/events/4242/book').set('Authorization', `Bearer ${user}`).send({ tickets: 1 });
    expect(book.status).toBe(404);
    const seats = await request(context.app).post('/api/events/4242/add-seats').set('Authorization', `Bearer ${admin}`).send({ seats: 1 });
    expect(seats.status).toBe(404);
  });

  it('EVT-17 validates update payloads and leaves the event unchanged on failure', async () => {
    await setup();
    const created = await create(futureEvent);
    const id = created.body.event.id as number;
    const bad = [{}, { version: 1 }, { ticketPrice: -5 }, { startsAt: 'nope' }, { category: 'opera' }, { name: '' }];
    for (const body of bad) {
      const response = await request(context.app).put(`/api/events/${id}`).set('Authorization', `Bearer ${admin}`).send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    const row = context.db.prepare('SELECT name, ticket_price_cents, version FROM events WHERE id = ?').get(id);
    expect(row).toEqual({ name: 'Jazz Night', ticket_price_cents: 2500, version: 1 });
  });

  it('EVT-18 update changes only the fields sent, bumps the version, and keeps seats', async () => {
    await setup();
    const created = await create(futureEvent);
    const id = created.body.event.id as number;
    const updated = await request(context.app)
      .put(`/api/events/${id}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ ticketPrice: 30.5, category: 'Theatre' });
    expect(updated.status).toBe(200);
    expect(updated.body.event).toMatchObject({
      eventCode: 'JAZZ-01', name: 'Jazz Night', venue: 'Town Hall', category: 'theatre',
      ticketPrice: 30.5, seatsAvailable: 100, version: 2,
    });
    const ignored = await request(context.app)
      .put(`/api/events/${id}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: 'Still 100 seats', seatsAvailable: 5 });
    expect(ignored.status).toBe(200);
    expect(ignored.body.event.seatsAvailable).toBe(100);
  });

  it('EVT-19 refuses to delete an event whose only booking was cancelled (current rule: any booking blocks delete)', async () => {
    await setup();
    const created = await create(futureEvent);
    const id = created.body.event.id as number;
    const booked = await request(context.app).post(`/api/events/${id}/book`).set('Authorization', `Bearer ${user}`).send({ tickets: 1 });
    await request(context.app).post(`/api/bookings/${booked.body.booking.id}/cancel`).set('Authorization', `Bearer ${user}`);
    const removed = await request(context.app).delete(`/api/events/${id}`).set('Authorization', `Bearer ${admin}`);
    expect(removed.status).toBe(409);
    expect(eventCount()).toBe(1);
  });

  it('EVT-20 rejects add-seats values that are not whole numbers of at least 1', async () => {
    await setup();
    const created = await create({ ...futureEvent, seatsAvailable: 3 });
    for (const seats of [0, -2, 1.5, '4']) {
      const response = await request(context.app)
        .post(`/api/events/${created.body.event.id}/add-seats`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ seats });
      expect(response.status, String(seats)).toBe(400);
    }
    const row = context.db.prepare('SELECT seats_available, seat_capacity FROM events WHERE id = ?').get(created.body.event.id);
    expect(row).toEqual({ seats_available: 3, seat_capacity: 3 });
  });
});
