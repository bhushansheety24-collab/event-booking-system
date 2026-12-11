-- Event booking schema.
--
-- Normal form:
--   1NF  Every column holds one value. Dates are ISO-8601 text, money is integer cents.
--   2NF  Each table has a single-column primary key, so non-key columns depend on the whole key.
--   3NF  Category, role, and booking status live in their own tables. An event stores
--        category_id, not a free-text category that could drift out of the allowed set.
--
-- Controlled exception:
--   bookings.unit_price_cents and bookings.total_price_cents are snapshots of what was
--   charged. They are facts about the booking, not copies of the event's current price.
--   The CHECK keeps total_price_cents equal to unit_price_cents * tickets.
--
-- Concurrency:
--   events.version is the optimistic-lock token. A booking or seat change succeeds only
--   when the version it read is still current, then increments the version.
--   Pessimistic locking uses BEGIN IMMEDIATE around the read-and-update. SQLite has no
--   SELECT FOR UPDATE; the immediate transaction is the write reservation.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS roles (
  name TEXT PRIMARY KEY
);

INSERT INTO roles (name) VALUES ('user') ON CONFLICT(name) DO NOTHING;
INSERT INTO roles (name) VALUES ('admin') ON CONFLICT(name) DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL REFERENCES roles(name),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

INSERT INTO categories (name) VALUES ('concert') ON CONFLICT(name) DO NOTHING;
INSERT INTO categories (name) VALUES ('conference') ON CONFLICT(name) DO NOTHING;
INSERT INTO categories (name) VALUES ('sports') ON CONFLICT(name) DO NOTHING;
INSERT INTO categories (name) VALUES ('theatre') ON CONFLICT(name) DO NOTHING;

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  venue TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  starts_at TEXT NOT NULL,
  ticket_price_cents INTEGER NOT NULL CHECK (ticket_price_cents >= 0),
  seats_available INTEGER NOT NULL CHECK (seats_available >= 0),
  -- Total seats the event can sell. seats_available is what remains.
  seat_capacity INTEGER NOT NULL DEFAULT 0 CHECK (seat_capacity >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_starts_at ON events (starts_at);
CREATE INDEX IF NOT EXISTS idx_events_category ON events (category_id);

CREATE TABLE IF NOT EXISTS booking_statuses (
  code TEXT PRIMARY KEY
);

INSERT INTO booking_statuses (code) VALUES ('confirmed') ON CONFLICT(code) DO NOTHING;
INSERT INTO booking_statuses (code) VALUES ('cancelled') ON CONFLICT(code) DO NOTHING;

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  event_id INTEGER NOT NULL REFERENCES events(id),
  tickets INTEGER NOT NULL CHECK (tickets >= 1),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  total_price_cents INTEGER NOT NULL CHECK (total_price_cents = unit_price_cents * tickets),
  booked_at TEXT NOT NULL,
  status TEXT NOT NULL REFERENCES booking_statuses(code),
  cancelled_at TEXT,
  CHECK (
    (status = 'confirmed' AND cancelled_at IS NULL)
    OR (status = 'cancelled' AND cancelled_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings (user_id, booked_at);
CREATE INDEX IF NOT EXISTS idx_bookings_event ON bookings (event_id);

-- One key belongs to one user. The same key cannot create a second booking.
-- request_hash is the fingerprint of event id + ticket count.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  created_at TEXT NOT NULL,
  UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_booking ON idempotency_keys (booking_id);
