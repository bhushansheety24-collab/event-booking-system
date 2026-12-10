import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { Express } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { hashPassword } from '../src/auth/password';
import { createApp } from '../src/app';
import type { Clock } from '../src/clock';
import { openDatabase } from '../src/db/connection';

export const JWT_SECRET = 'test-secret';

export interface TestClock extends Clock {
  current: Date;
  set(iso: string): void;
}

export interface TestContext {
  app: Express;
  db: DatabaseSync;
  clock: TestClock;
  databasePath: string;
  close(): void;
  release(): void;
  reopen(): DatabaseSync;
}

export function createTestContext(now = '2026-06-01T12:00:00.000Z'): TestContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ebs-'));
  const databasePath = path.join(dir, 'test.sqlite');
  let db = openDatabase(databasePath);
  let open = true;
  const closeDb = () => {
    if (!open) return;
    db.close();
    open = false;
  };
  const clock: TestClock = {
    current: new Date(now),
    now() {
      return new Date(this.current);
    },
    set(iso: string) {
      this.current = new Date(iso);
    },
  };
  const app = createApp({ db, clock, jwtSecret: JWT_SECRET });

  return {
    app,
    get db() {
      return db;
    },
    clock,
    databasePath,
    close() {
      closeDb();
      fs.rmSync(dir, { recursive: true, force: true });
    },
    release() {
      closeDb();
    },
    reopen() {
      closeDb();
      db = openDatabase(databasePath);
      open = true;
      return db;
    },
  };
}

export function insertUser(
  db: DatabaseSync,
  input: { email: string; password: string; name: string; role: 'user' | 'admin' },
): number {
  const result = db.prepare(
    `INSERT INTO users (email, password_hash, name, role, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(input.email.toLowerCase(), hashPassword(input.password), input.name, input.role, '2026-06-01T12:00:00.000Z');
  return Number(result.lastInsertRowid);
}

export async function login(app: Express, email: string, password: string): Promise<string> {
  const response = await request(app).post('/api/auth/login').send({ email, password });
  if (response.status !== 200) {
    throw new Error(`Login failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body.token as string;
}

export const futureEvent = {
  eventCode: 'JAZZ-01',
  name: 'Jazz Night',
  venue: 'Town Hall',
  category: 'concert',
  startsAt: '2026-07-01T18:00:00.000Z',
  ticketPrice: 25,
  seatsAvailable: 100,
};
