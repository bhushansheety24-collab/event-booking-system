import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, insertUser, type TestContext } from './helpers';

describe('auth', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  it('registers a user and logs them in with a token', async () => {
    context = createTestContext();
    const registered = await request(context.app).post('/api/auth/register').send({
      name: 'Ada Lovelace',
      email: 'Ada@Example.com',
      password: 'password1',
      role: 'admin',
    });

    expect(registered.status).toBe(201);
    expect(registered.body.user).toMatchObject({
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      role: 'user',
    });
    expect(registered.body.user.password).toBeUndefined();

    const login = await request(context.app).post('/api/auth/login').send({
      email: 'ada@example.com',
      password: 'password1',
    });
    expect(login.status).toBe(200);
    expect(typeof login.body.token).toBe('string');
    expect(login.body.user.role).toBe('user');

    const denied = await request(context.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({});
    expect(denied.status).toBe(403);
  });

  it('rejects a duplicate email, a short password, and a wrong password', async () => {
    context = createTestContext();
    await request(context.app).post('/api/auth/register').send({
      name: 'Ada',
      email: 'ada@example.com',
      password: 'password1',
    });

    const duplicate = await request(context.app).post('/api/auth/register').send({
      name: 'Ada Again',
      email: 'ada@example.com',
      password: 'password1',
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toMatch(/already exists/i);

    const shortPassword = await request(context.app).post('/api/auth/register').send({
      name: 'Grace',
      email: 'grace@example.com',
      password: 'short',
    });
    expect(shortPassword.status).toBe(400);
    expect(shortPassword.body.error).toMatch(/at least 8/);

    const wrong = await request(context.app).post('/api/auth/login').send({
      email: 'ada@example.com',
      password: 'not-the-password',
    });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe('Invalid email or password');
  });

  it('requires a bearer token on protected routes', async () => {
    context = createTestContext();
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    const missing = await request(context.app).get('/api/events');
    expect(missing.status).toBe(401);
    expect(missing.headers['x-content-type-options']).toBe('nosniff');

    const invalid = await request(context.app).get('/api/events').set('Authorization', 'Bearer not-a-token');
    expect(invalid.status).toBe(401);
  });
});
