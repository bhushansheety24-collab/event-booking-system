import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function busyTimeoutMs(): number {
  const configured = Number(process.env.SQLITE_BUSY_TIMEOUT_MS ?? 8000);
  if (!Number.isInteger(configured) || configured < 1) return 8000;
  return configured;
}

/**
 * Opens a file-backed SQLite database.
 * WAL lets readers proceed while one writer holds a transaction, which is what
 * the pessimistic path relies on: other writers wait at BEGIN IMMEDIATE instead
 * of failing immediately.
 */
export function openDatabase(databasePath: string): DatabaseSync {
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }

  const timeout = busyTimeoutMs();
  const db = new DatabaseSync(databasePath, {
    enableForeignKeyConstraints: true,
    timeout,
  });
  db.exec(`PRAGMA busy_timeout = ${timeout}`);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA synchronous = FULL');
  if (databasePath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
  }
  return db;
}
