import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const CAPACITY_TRIGGER = `
CREATE TRIGGER IF NOT EXISTS bookings_confirm_within_capacity
AFTER INSERT ON bookings
FOR EACH ROW
WHEN NEW.status = 'confirmed'
BEGIN
  SELECT RAISE(ABORT, 'confirmed tickets exceed seat capacity')
  WHERE (
    SELECT COALESCE(SUM(tickets), 0)
    FROM bookings
    WHERE event_id = NEW.event_id AND status = 'confirmed'
  ) > (
    SELECT seat_capacity FROM events WHERE id = NEW.event_id
  );
END;
`;

export function migrate(db: DatabaseSync): void {
  const schemaPath = fileURLToPath(new URL('./schema.sql', import.meta.url));
  const sql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(sql);
  ensureSeatCapacity(db);
  db.exec(CAPACITY_TRIGGER);
}

/**
 * Databases created before seat_capacity existed keep their rows.
 * Capacity is rebuilt once, from the seats still free plus tickets already confirmed.
 */
function ensureSeatCapacity(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(events)').all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === 'seat_capacity')) return;

  db.exec('ALTER TABLE events ADD COLUMN seat_capacity INTEGER NOT NULL DEFAULT 0 CHECK (seat_capacity >= 0)');
  db.exec(`
    UPDATE events
    SET seat_capacity = seats_available + COALESCE((
      SELECT SUM(tickets)
      FROM bookings
      WHERE bookings.event_id = events.id AND bookings.status = 'confirmed'
    ), 0)
  `);
}
