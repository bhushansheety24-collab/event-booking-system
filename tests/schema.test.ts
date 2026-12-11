import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from './helpers';

describe('normalized schema', () => {
  let context: TestContext;

  afterEach(() => {
    context?.close();
  });

  it('stores category, role, and booking status as reference data', () => {
    context = createTestContext();
    const tables = context.db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).all() as Array<{ name: string }>;
    const names = tables.map((table) => table.name);

    expect(names).toEqual(expect.arrayContaining([
      'roles',
      'users',
      'categories',
      'events',
      'booking_statuses',
      'bookings',
    ]));

    const eventColumns = context.db.prepare('PRAGMA table_info(events)').all() as Array<{ name: string }>;
    const columnNames = eventColumns.map((column) => column.name);
    expect(columnNames).toContain('category_id');
    expect(columnNames).toContain('version');
    expect(columnNames).toContain('seat_capacity');
    expect(columnNames).not.toContain('category');

    const categories = context.db.prepare('SELECT name FROM categories ORDER BY name').all() as Array<{ name: string }>;
    expect(categories.map((row) => row.name)).toEqual(['concert', 'conference', 'sports', 'theatre']);
  });

  it('rejects a duplicate event code and a booking total that does not match the unit price', () => {
    context = createTestContext();
    const category = context.db.prepare("SELECT id FROM categories WHERE name = 'concert'").get() as { id: number };
    const insert = context.db.prepare(
      `INSERT INTO events (
         event_code, name, venue, category_id, starts_at, ticket_price_cents,
         seats_available, seat_capacity, version, created_at, updated_at
       ) VALUES (?, 'Jazz', 'Hall', ?, '2026-07-01T18:00:00.000Z', 2500, 10, 10, 1, '2026-06-01T12:00:00.000Z', '2026-06-01T12:00:00.000Z')`,
    );
    insert.run('JAZZ-01', category.id);
    expect(() => insert.run('JAZZ-01', category.id)).toThrow(/UNIQUE constraint failed/);

    const user = context.db.prepare(
      `INSERT INTO users (email, password_hash, name, role, created_at)
       VALUES ('a@example.com', 'hash', 'Ada', 'user', '2026-06-01T12:00:00.000Z')`,
    ).run();
    const event = context.db.prepare("SELECT id FROM events WHERE event_code = 'JAZZ-01'").get() as { id: number };
    expect(() => context.db.prepare(
      `INSERT INTO bookings (
         user_id, event_id, tickets, unit_price_cents, total_price_cents, booked_at, status
       ) VALUES (?, ?, 2, 2500, 1000, '2026-06-01T12:00:00.000Z', 'confirmed')`,
    ).run(Number(user.lastInsertRowid), event.id)).toThrow(/CHECK constraint failed/);
  });
});
