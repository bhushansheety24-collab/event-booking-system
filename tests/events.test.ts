import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, futureEvent, insertUser, login, type TestContext } from './helpers';

describe('events', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  async function adminToken(): Promise<string> {
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    return login(context.app, 'admin@example.com', 'password1');
  }

  it('lets an admin create an event and lists only upcoming events', async () => {
    context = createTestContext();
    const token = await adminToken();

    const created = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${token}`)
      .send(futureEvent);
    expect(created.status).toBe(201);
    expect(created.body.event).toMatchObject({
      eventCode: 'JAZZ-01',
      category: 'concert',
      ticketPrice: 25,
      seatsAvailable: 100,
      version: 1,
    });

    await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...futureEvent, eventCode: 'OLD-01', name: 'Already played', startsAt: '2026-05-01T18:00:00.000Z' });

    const list = await request(context.app).get('/api/events').set('Authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.events.map((event: { eventCode: string }) => event.eventCode)).toEqual(['JAZZ-01']);
  });

  it('rejects a duplicate event code on create and on update', async () => {
    context = createTestContext();
    const token = await adminToken();
    await request(context.app).post('/api/events').set('Authorization', `Bearer ${token}`).send(futureEvent);
    const second = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...futureEvent, eventCode: 'PLAY-02', name: 'The Play' });
    expect(second.status).toBe(201);

    const duplicate = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...futureEvent, name: 'Other jazz' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe("An event with code 'JAZZ-01' already exists");

    const renamed = await request(context.app)
      .put(`/api/events/${second.body.event.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ eventCode: 'JAZZ-01' });
    expect(renamed.status).toBe(409);
    expect(renamed.body.error).toBe("An event with code 'JAZZ-01' already exists");

    const unchanged = await request(context.app).get('/api/events').set('Authorization', `Bearer ${token}`);
    const play = unchanged.body.events.find((event: { eventCode: string }) => event.eventCode === 'PLAY-02');
    expect(play).toBeTruthy();
  });

  it('searches by name, venue, category, date, and price', async () => {
    context = createTestContext();
    const token = await adminToken();
    const events = [
      futureEvent,
      { ...futureEvent, eventCode: 'CUP-01', name: 'City Cup', venue: 'Stadium', category: 'sports', ticketPrice: 80, startsAt: '2026-08-01T15:00:00.000Z' },
      { ...futureEvent, eventCode: 'CONF-01', name: 'Dev Conf', venue: 'Convention Centre', category: 'conference', ticketPrice: 40, startsAt: '2026-09-01T09:00:00.000Z' },
    ];
    for (const event of events) {
      const response = await request(context.app).post('/api/events').set('Authorization', `Bearer ${token}`).send(event);
      expect(response.status).toBe(201);
    }

    const byName = await request(context.app).get('/api/events/search').query({ name: 'jazz' }).set('Authorization', `Bearer ${token}`);
    expect(byName.body.events.map((event: { eventCode: string }) => event.eventCode)).toEqual(['JAZZ-01']);

    const byVenue = await request(context.app).get('/api/events/search').query({ venue: 'Stadium' }).set('Authorization', `Bearer ${token}`);
    expect(byVenue.body.events).toHaveLength(1);
    expect(byVenue.body.events[0].eventCode).toBe('CUP-01');

    const byCategory = await request(context.app).get('/api/events/search').query({ category: 'conference' }).set('Authorization', `Bearer ${token}`);
    expect(byCategory.body.events[0].eventCode).toBe('CONF-01');

    const byDate = await request(context.app)
      .get('/api/events/search')
      .query({ from: '2026-08-01', to: '2026-08-02' })
      .set('Authorization', `Bearer ${token}`);
    expect(byDate.body.events.map((event: { eventCode: string }) => event.eventCode)).toEqual(['CUP-01']);

    const byPrice = await request(context.app)
      .get('/api/events/search')
      .query({ minPrice: 30, maxPrice: 50 })
      .set('Authorization', `Bearer ${token}`);
    expect(byPrice.body.events.map((event: { eventCode: string }) => event.eventCode)).toEqual(['CONF-01']);
  });

  it('updates details, blocks a stale version, and deletes an event with no bookings', async () => {
    context = createTestContext();
    const token = await adminToken();
    const created = await request(context.app).post('/api/events').set('Authorization', `Bearer ${token}`).send(futureEvent);

    const stale = await request(context.app)
      .put(`/api/events/${created.body.event.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Stale write', version: 0 });
    expect(stale.status).toBe(409);

    const updated = await request(context.app)
      .put(`/api/events/${created.body.event.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Jazz Night Late Show', venue: 'River Hall', version: 1 });
    expect(updated.status).toBe(200);
    expect(updated.body.event).toMatchObject({ name: 'Jazz Night Late Show', venue: 'River Hall', version: 2 });

    const removed = await request(context.app)
      .delete(`/api/events/${created.body.event.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(removed.status).toBe(204);

    const list = await request(context.app).get('/api/events').set('Authorization', `Bearer ${token}`);
    expect(list.body.events).toHaveLength(0);
  });

  it('rejects an unknown category and hides admin routes from a normal user', async () => {
    context = createTestContext();
    const token = await adminToken();
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    const userToken = await login(context.app, 'ada@example.com', 'password1');

    const unknown = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...futureEvent, category: 'opera' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toMatch(/Unknown category/);

    const forbidden = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${userToken}`)
      .send(futureEvent);
    expect(forbidden.status).toBe(403);
  });
});
