import { DatabaseSync } from 'node:sqlite';

/**
 * Reserves the SQLite write lock before any read inside `work`.
 * A second connection's BEGIN IMMEDIATE waits (up to the busy timeout) instead
 * of reading seats that this transaction is about to change. That is the
 * pessimistic lock: the critical section includes the decision and the write.
 */
export function withImmediateTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // The transaction may already have been rolled back.
    }
    throw error;
  }
}
