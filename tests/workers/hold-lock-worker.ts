import { parentPort, workerData } from 'node:worker_threads';
import { openDatabase } from '../../src/db/connection';

const input = workerData as { databasePath: string; release: SharedArrayBuffer };
const db = openDatabase(input.databasePath);

try {
  db.exec('BEGIN IMMEDIATE');
  parentPort?.postMessage({ locked: true });
  const release = new Int32Array(input.release);
  Atomics.wait(release, 0, 0);
  db.exec('COMMIT');
} finally {
  db.close();
}
