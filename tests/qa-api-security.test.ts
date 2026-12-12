import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { openDatabase } from '../src/db/connection';
import { createTestContext, futureEvent, insertUser, JWT_SECRET, login, type TestContext } from './helpers';

/** QA audit: HTTP contract, error shape, security middleware, and configuration. */
describe('QA: API contract and security', () => {
  let context: TestContext;

  afterEach(() => context?.close());

  async function setup(): Promise<{ admin: string; user: string }> {
    context = createTestContext();
    insertUser(context.db, { email: 'admin@example.com', password: 'password1', name: 'Admin', role: 'admin' });
    insertUser(context.db, { email: 'ada@example.com', password: 'password1', name: 'Ada', role: 'user' });
    return {
      admin: await login(context.app, 'admin@example.com', 'password1'),
      user: await login(context.app, 'ada@example.com', 'password1'),
    };
  }

  it('API-01 returns 400 with a JSON error for malformed JSON', async () => {
    await setup();
    const response = await request(context.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": broken');
    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({ error: 'Request body must be valid JSON' });
  });

  it('API-02 returns 400 when the body is not a JSON object', async () => {
    await setup();
    const asArray = await request(context.app).post('/api/auth/register').send([1, 2]);
    expect(asArray.status).toBe(400);
    expect(typeof asArray.body.error).toBe('string');

    const asText = await request(context.app).post('/api/auth/login').set('Content-Type', 'text/plain').send('hello');
    expect(asText.status).toBe(400);
    expect(typeof asText.body.error).toBe('string');
  });

  it('API-03 rejects an oversized JSON body with 413 instead of a server error', async () => {
    await setup();
    const response = await request(context.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'ada@example.com', password: 'x'.repeat(200_000) }));
    expect(response.status).toBe(413);
    expect(typeof response.body.error).toBe('string');
  });

  it('API-04 rejects an unsupported request charset with 415 instead of a server error', async () => {
    await setup();
    const response = await request(context.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json; charset=latin9')
      .send('{}');
    expect(response.status).toBe(415);
    expect(typeof response.body.error).toBe('string');
  });

  it('API-05 uses the same { error } JSON shape for 400, 401, 403, 404 and 409 responses', async () => {
    const { admin, user } = await setup();
    const created = await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send(futureEvent);
    const responses = [
      await request(context.app).post('/api/auth/register').send({}),
      await request(context.app).get('/api/events'),
      await request(context.app).post('/api/events').set('Authorization', `Bearer ${user}`).send(futureEvent),
      await request(context.app).put('/api/events/9999').set('Authorization', `Bearer ${admin}`).send({ name: 'X' }),
      await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send(futureEvent),
    ];
    expect(created.status).toBe(201);
    expect(responses.map((response) => response.status)).toEqual([400, 401, 403, 404, 409]);
    for (const response of responses) {
      expect(response.headers['content-type']).toMatch(/application\/json/);
      expect(Object.keys(response.body)).toEqual(['error']);
      expect(typeof response.body.error).toBe('string');
    }
  });

  it('API-06 sets the security headers on success and error responses and hides X-Powered-By', async () => {
    const { user } = await setup();
    for (const response of [
      await request(context.app).get('/health'),
      await request(context.app).get('/api/events').set('Authorization', `Bearer ${user}`),
      await request(context.app).get('/api/events'),
    ]) {
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(response.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
      expect(response.headers['x-powered-by']).toBeUndefined();
    }
  });

  it('API-07 sends no CORS allow-origin header to a foreign origin', async () => {
    const { user } = await setup();
    const preflight = await request(context.app)
      .options('/api/events')
      .set('Origin', 'https://attacker.example')
      .set('Access-Control-Request-Method', 'GET');
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();

    const simple = await request(context.app)
      .get('/api/events')
      .set('Origin', 'https://attacker.example')
      .set('Authorization', `Bearer ${user}`);
    expect(simple.status).toBe(200);
    expect(simple.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('API-08 answers the health check without authentication', async () => {
    await setup();
    const response = await request(context.app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('API-09 never returns password hashes from auth endpoints', async () => {
    await setup();
    const registered = await request(context.app)
      .post('/api/auth/register')
      .send({ name: 'Grace', email: 'grace@example.com', password: 'password1' });
    const loggedIn = await request(context.app)
      .post('/api/auth/login')
      .send({ email: 'grace@example.com', password: 'password1' });
    for (const text of [registered.text, loggedIn.text]) {
      expect(text).not.toMatch(/password/i);
      expect(text).not.toMatch(/\$2[aby]\$/);
    }
    const claims = jwt.decode(loggedIn.body.token) as Record<string, unknown>;
    expect(Object.keys(claims).sort()).toEqual(['email', 'exp', 'iat', 'role', 'sub']);
  });

  it('API-10 hides internal error details behind a generic 500 message', async () => {
    const { admin } = await setup();
    const created = await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send(futureEvent);
    // A correctly signed token whose user row does not exist forces an internal failure.
    const ghost = jwt.sign({ sub: '999', email: 'ghost@example.com', role: 'user' }, JWT_SECRET);
    const response = await request(context.app)
      .post(`/api/events/${created.body.event.id}/book`)
      .set('Authorization', `Bearer ${ghost}`)
      .send({ tickets: 1 });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.text).not.toMatch(/SQLITE|FOREIGN KEY|at .*\.ts/);
  });

  // Known defect DEF-03: kept as an expected failure until the auth design decision is made.
  it.fails('API-11 [DEF-03] returns 401 (not 500) when a valid token names a user that no longer exists', async () => {
    const { admin } = await setup();
    const created = await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send(futureEvent);
    const ghost = jwt.sign({ sub: '999', email: 'ghost@example.com', role: 'user' }, JWT_SECRET);
    const response = await request(context.app)
      .post(`/api/events/${created.body.event.id}/book`)
      .set('Authorization', `Bearer ${ghost}`)
      .send({ tickets: 1 });
    expect(response.status).toBe(401);
  });

  // Known defect DEF-07: unknown API paths fall through to Express's HTML 404 page.
  it.fails('API-12 [DEF-07] returns a JSON { error } body for an unknown API route', async () => {
    const { user } = await setup();
    const response = await request(context.app).get('/api/does-not-exist').set('Authorization', `Bearer ${user}`);
    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
  });

  it('API-13 rejects route ids that are not positive whole numbers with 400', async () => {
    const { admin, user } = await setup();
    for (const id of ['0', '-1', '1.5', 'abc', '01']) {
      const book = await request(context.app).post(`/api/events/${id}/book`).set('Authorization', `Bearer ${user}`).send({ tickets: 1 });
      expect(book.status).toBe(400);
      expect(book.body.error).toBe('Event id must be a positive whole number');
      const update = await request(context.app).put(`/api/events/${id}`).set('Authorization', `Bearer ${admin}`).send({ name: 'X' });
      expect(update.status).toBe(400);
      const cancel = await request(context.app).post(`/api/bookings/${id}/cancel`).set('Authorization', `Bearer ${user}`);
      expect(cancel.status).toBe(400);
      expect(cancel.body.error).toBe('Booking id must be a positive whole number');
    }
  });

  it('API-15 treats SQL injection payloads in search and login as plain data', async () => {
    const { admin, user } = await setup();
    await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send(futureEvent);
    for (const payload of ["' OR 1=1 --", "%' OR '1'='1", 'x"; DROP TABLE events; --']) {
      for (const field of ['name', 'venue', 'category']) {
        const response = await request(context.app).get('/api/events/search').query({ [field]: payload }).set('Authorization', `Bearer ${user}`);
        expect(response.status, `${field}=${payload}`).toBe(200);
        expect(response.body.events).toEqual([]);
      }
    }
    const loginAttempt = await request(context.app).post('/api/auth/login').send({ email: "admin@example.com' --", password: 'x' });
    expect(loginAttempt.status).toBe(400);
    const tables = context.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'events'").get() as { n: number };
    expect(Number(tables.n)).toBe(1);
    const events = context.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number };
    expect(Number(events.n)).toBe(1);
  });

  it('API-14 rejects an unknown lock mode with 400', async () => {
    const { admin, user } = await setup();
    const created = await request(context.app).post('/api/events').set('Authorization', `Bearer ${admin}`).send(futureEvent);
    const response = await request(context.app)
      .post(`/api/events/${created.body.event.id}/book`)
      .query({ lock: 'none' })
      .set('Authorization', `Bearer ${user}`)
      .send({ tickets: 1 });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/lock must be either/);
  });
});

describe('QA: environment configuration', () => {
  const projectRoot = path.resolve(fileURLToPath(import.meta.url), '..', '..');

  it('ENV-01 applies documented defaults and rejects an invalid PORT', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({
      port: 3001,
      jwtSecret: 'dev-only-change-me',
      databasePath: 'data/event-booking.sqlite',
      adminName: 'Administrator',
    });
    expect(config.adminEmail).toBeUndefined();
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ PORT: '0' })).toThrow(/PORT/);
    expect(loadConfig({ PORT: '4000', JWT_SECRET: 's', DATABASE_PATH: 'x.sqlite' })).toMatchObject({
      port: 4000,
      jwtSecret: 's',
      databasePath: 'x.sqlite',
    });
  });

  it('ENV-02 uses SQLITE_BUSY_TIMEOUT_MS and falls back to 8000 ms for invalid values', () => {
    const previous = process.env.SQLITE_BUSY_TIMEOUT_MS;
    try {
      process.env.SQLITE_BUSY_TIMEOUT_MS = '1234';
      const custom = openDatabase(':memory:');
      expect((custom.prepare('PRAGMA busy_timeout').get() as { timeout: number }).timeout).toBe(1234);
      custom.close();

      process.env.SQLITE_BUSY_TIMEOUT_MS = 'not-a-number';
      const fallback = openDatabase(':memory:');
      expect((fallback.prepare('PRAGMA busy_timeout').get() as { timeout: number }).timeout).toBe(8000);
      fallback.close();
    } finally {
      if (previous === undefined) delete process.env.SQLITE_BUSY_TIMEOUT_MS;
      else process.env.SQLITE_BUSY_TIMEOUT_MS = previous;
    }
  });

  it('ENV-03 refuses to start in production with the default JWT secret', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ebs-env-'));
    try {
      const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
        cwd: projectRoot,
        env: { PATH: process.env.PATH, NODE_ENV: 'production', DATABASE_PATH: path.join(dir, 'db.sqlite'), PORT: '38123' },
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/JWT_SECRET must be changed/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ENV-04 refuses to seed an admin whose ADMIN_PASSWORD is shorter than 8 characters', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ebs-env-'));
    try {
      const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
        cwd: projectRoot,
        env: {
          PATH: process.env.PATH,
          DATABASE_PATH: path.join(dir, 'db.sqlite'),
          PORT: '38123',
          ADMIN_EMAIL: 'admin@example.com',
          ADMIN_PASSWORD: 'short',
        },
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/ADMIN_PASSWORD must be at least 8 characters/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
