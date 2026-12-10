import { parentPort, workerData } from 'node:worker_threads';
import { openDatabase } from '../../src/db/connection';
import { bookTickets, type LockMode } from '../../src/modules/bookings/booking.service';

interface WorkerInput {
  databasePath: string;
  userId: number;
  eventId: number;
  tickets: number;
  lock: LockMode;
  now: string;
  raceDelayMs: number;
}

const input = workerData as WorkerInput;
const db = openDatabase(input.databasePath);

try {
  const booking = bookTickets(db, { now: () => new Date(input.now) }, {
    userId: input.userId,
    eventId: input.eventId,
    tickets: input.tickets,
    lock: input.lock,
    raceDelayMs: input.raceDelayMs,
  });
  parentPort?.postMessage({ ok: true, bookingId: booking.id });
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    message: error instanceof Error ? error.message : 'Booking failed',
  });
} finally {
  db.close();
}
