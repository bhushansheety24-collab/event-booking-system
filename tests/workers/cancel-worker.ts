import { parentPort, workerData } from 'node:worker_threads';
import { openDatabase } from '../../src/db/connection';
import { cancelBooking, type LockMode } from '../../src/modules/bookings/booking.service';

interface WorkerInput {
  databasePath: string;
  userId: number;
  bookingId: number;
  lock: LockMode;
  now: string;
  /** Optional start barrier so every worker begins at the same moment. */
  startGate?: Int32Array;
}

const input = workerData as WorkerInput;
const db = openDatabase(input.databasePath);

if (input.startGate) {
  Atomics.add(input.startGate, 0, 1);
  Atomics.wait(input.startGate, 1, 0, 5_000);
}

try {
  const booking = cancelBooking(db, { now: () => new Date(input.now) }, {
    userId: input.userId,
    bookingId: input.bookingId,
    lock: input.lock,
  });
  parentPort?.postMessage({ ok: true, status: booking.status });
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    message: error instanceof Error ? error.message : 'Cancel failed',
  });
} finally {
  db.close();
}
