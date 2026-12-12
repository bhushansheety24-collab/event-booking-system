import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, futureEvent, insertUser, JWT_SECRET, login, type TestContext } from './helpers';

/** QA audit: registration, login, tokens, and role checks beyond tests/auth.test.ts. */
describe('QA: authentication and authorization', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  const valid = { name: 'Ada Lovelace', email: 'ada@example.com', password: 'password1' };

  function register(body: unknown) {
    return request(context.app).post('/api/auth/register').send(body as object);
  }

  it('AUTH-01 rejects malformed email addresses at registration', async () => {
    context = createTestContext();
    for (const email of ['not-an-email', 'ada@', '@example.com', 'ada example@x.com', '']) {
      const response = await register({ ...valid, email });
      expect(response.status).toBe(400);
      expect(response.body.error).toMatch(/valid email/);
    }
    const users = context.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
    expect(Number(users.n)).toBe(0);
  });

  it('AUTH-02 rejects registration with each required field missing', async () => {
    context = createTestContext();
    for (const field of ['name', 'email', 'password'] as const) {
      const body: Record<string, string> = { ...valid };
      delete body[field];
      const response = await register(body);
      expect(response.status, field).toBe(400);
      expect(typeof response.body.error).toBe('string');
    }
    const blankName = await register({ ...valid, name: '   ' });
    expect(blankName.status).toBe(400);
    expect(blankName.body.error).toMatch(/Name is required/);
  });

  it('AUTH-03 enforces the 8-72 character password length rule at the boundaries', async () => {
    context = createTestContext();
    expect((await register({ ...valid, email: 'a7@example.com', password: '1234567' })).status).toBe(400);
    expect((await register({ ...valid, email: 'a8@example.com', password: '12345678' })).status).toBe(201);
    expect((await register({ ...valid, email: 'a72@example.com', password: 'p'.repeat(72) })).status).toBe(201);
    const tooLong = await register({ ...valid, email: 'a73@example.com', password: 'p'.repeat(73) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error).toMatch(/at most 72/);
  });

  it('AUTH-04 rejects a password longer than 72 bytes so bcrypt cannot silently truncate it', async () => {
    context = createTestContext();
    // 36 two-byte characters fill bcrypt's 72-byte input; anything after them would be ignored.
    const prefix = 'é'.repeat(36);
    const response = await register({ ...valid, password: `${prefix}AAAAAAAA` });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/72/);

    // A multibyte password that fits in 72 bytes still works, and only the exact password logs in.
    const fits = `${'é'.repeat(30)}AAAAAAAA`;
    expect((await register({ ...valid, email: 'fits@example.com', password: fits })).status).toBe(201);
    expect((await request(context.app).post('/api/auth/login').send({ email: 'fits@example.com', password: fits })).status).toBe(200);
    const wrong = await request(context.app)
      .post('/api/auth/login')
      .send({ email: 'fits@example.com', password: `${'é'.repeat(30)}AAAAAAAB` });
    expect(wrong.status).toBe(401);
  });

  it('AUTH-05 treats email as case-insensitive and trims surrounding spaces', async () => {
    context = createTestContext();
    expect((await register({ ...valid, email: '  Ada@Example.COM ' })).status).toBe(201);
    const duplicate = await register({ ...valid, email: 'ADA@example.com' });
    expect(duplicate.status).toBe(409);
    const loggedIn = await request(context.app).post('/api/auth/login').send({ email: 'ADA@EXAMPLE.COM', password: 'password1' });
    expect(loggedIn.status).toBe(200);
    expect(loggedIn.body.user.email).toBe('ada@example.com');
  });

  it('AUTH-06 gives the same 401 message for an unknown email and a wrong password', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    const unknown = await request(context.app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'password1' });
    const wrong = await request(context.app).post('/api/auth/login').send({ email: 'ada@example.com', password: 'password2' });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(unknown.body.token).toBeUndefined();
  });

  it('AUTH-07 validates the login body before checking credentials', async () => {
    context = createTestContext();
    expect((await request(context.app).post('/api/auth/login').send({ email: 'ada@example.com' })).status).toBe(400);
    expect((await request(context.app).post('/api/auth/login').send({ password: 'password1' })).status).toBe(400);
    expect((await request(context.app).post('/api/auth/login').send({ email: 'bad', password: 'password1' })).status).toBe(400);
  });

  it('AUTH-08 issues a token that expires seven days after login', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    const token = await login(context.app, 'ada@example.com', 'password1');
    const claims = jwt.decode(token) as { iat: number; exp: number; sub: string; role: string };
    expect(claims.exp - claims.iat).toBe(7 * 24 * 60 * 60);
    expect(claims.role).toBe('user');
  });

  it('AUTH-09 rejects expired, wrongly signed, unsigned, and tampered tokens', async () => {
    context = createTestContext();
    const userId = insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    const claims = { sub: String(userId), email: 'ada@example.com', role: 'user' };
    const genuine = await login(context.app, 'ada@example.com', 'password1');
    const [header, , signature] = genuine.split('.');
    const elevated = Buffer.from(JSON.stringify({ ...claims, role: 'admin', iat: 1, exp: 9999999999 })).toString('base64url');

    const tokens = {
      expired: jwt.sign(claims, JWT_SECRET, { expiresIn: -10 }),
      wrongSecret: jwt.sign(claims, 'another-secret'),
      unsigned: jwt.sign(claims, '', { algorithm: 'none' } as jwt.SignOptions),
      tampered: `${header}.${elevated}.${signature}`,
      badRole: jwt.sign({ ...claims, role: 'superuser' }, JWT_SECRET),
      badSubject: jwt.sign({ ...claims, sub: 'abc' }, JWT_SECRET),
    };
    for (const [label, token] of Object.entries(tokens)) {
      const response = await request(context.app).get('/api/bookings/me').set('Authorization', `Bearer ${token}`);
      expect(response.status, label).toBe(401);
      expect(response.body.error).toBe('Invalid or expired token');
    }
  });

  it('AUTH-10 requires the exact "Bearer <token>" authorization scheme', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    const token = await login(context.app, 'ada@example.com', 'password1');
    for (const value of [token, `Token ${token}`, `bearer ${token}`, 'Bearer ', 'Bearer']) {
      const response = await request(context.app).get('/api/bookings/me').set('Authorization', value);
      expect(response.status, value.slice(0, 12)).toBe(401);
    }
    const ok = await request(context.app).get('/api/bookings/me').set('Authorization', `Bearer ${token}`);
    expect(ok.status).toBe(200);
  });

  it('AUTH-11 protects every event and booking route with authentication', async () => {
    context = createTestContext();
    const routes: Array<[string, string]> = [
      ['get', '/api/events'],
      ['get', '/api/events/search'],
      ['post', '/api/events'],
      ['put', '/api/events/1'],
      ['delete', '/api/events/1'],
      ['post', '/api/events/1/book'],
      ['post', '/api/events/1/add-seats'],
      ['get', '/api/bookings/me'],
      ['post', '/api/bookings/1/cancel'],
    ];
    for (const [method, route] of routes) {
      const agent = request(context.app) as unknown as Record<string, (url: string) => request.Test>;
      const response = await agent[method](route);
      expect(response.status, `${method} ${route}`).toBe(401);
      expect(response.body.error).toBe('Authentication required');
    }
  });

  it('AUTH-12 forbids normal users from every admin action and leaves data unchanged', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const user = await login(context.app, 'ada@example.com', 'password1');
    const created = await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send(futureEvent);
    const id = created.body.event.id as number;

    const attempts = [
      await request(context.app).post('/api/events').set('Authorization', `Bearer ${user}`).send({ ...futureEvent, eventCode: 'NEW-1' }),
      await request(context.app).put(`/api/events/${id}`).set('Authorization', `Bearer ${user}`).send({ name: 'Hacked' }),
      await request(context.app).delete(`/api/events/${id}`).set('Authorization', `Bearer ${user}`),
      await request(context.app).post(`/api/events/${id}/add-seats`).set('Authorization', `Bearer ${user}`).send({ seats: 5 }),
    ];
    for (const response of attempts) {
      expect(response.status).toBe(403);
      expect(response.body.error).toBe('Only admins can perform this action');
    }
    const row = context.db.prepare('SELECT name, seats_available, version FROM events WHERE id = ?').get(id) as {
      name: string; seats_available: number; version: number;
    };
    expect(row).toEqual({ name: 'Jazz Night', seats_available: 100, version: 1 });
    const count = context.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number };
    expect(Number(count.n)).toBe(1);
  });

  it('AUTH-13 lets an admin perform every admin action', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    const admin = await login(context.app, 'admin@example.com', 'password1');
    const created = await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send(futureEvent);
    expect(created.status).toBe(201);
    const id = created.body.event.id as number;
    expect((await request(context.app).put(`/api/events/${id}`).set('Authorization', `Bearer ${admin}`).send({ name: 'Renamed' })).status).toBe(200);
    expect((await request(context.app).post(`/api/events/${id}/add-seats`).set('Authorization', `Bearer ${admin}`).send({ seats: 1 })).status).toBe(200);
    expect((await request(context.app).delete(`/api/events/${id}`).set('Authorization', `Bearer ${admin}`)).status).toBe(204);
  });
});
