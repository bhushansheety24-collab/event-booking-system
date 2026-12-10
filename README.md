# Event Booking System

REST API for publishing events and booking tickets. Accounts use JWT. Event, booking, and seat changes are stored in a SQLite file, and two bookings for the same seats cannot both succeed.

## Business rules

- Event codes are unique. Creating or renaming an event onto a code that already exists returns `409` and does not change the other event.
- A booking asks for a whole number of tickets, at least 1, and no more than the seats still available. Anything else returns `400` and the seat count stays as it was.
- An event whose start time is in the past, or exactly now, cannot be booked.
- A successful booking stores the user, the event, the ticket count, the unit price at that moment, the total (`unit price × tickets`), the booking time, and a status of `confirmed` or `cancelled`.
- Only the user who made a booking can cancel it, and only before the event starts. Cancellation marks it `cancelled`, puts the tickets back into the seats available, and a second cancellation is rejected.

## Stack

- Node.js 22+ with TypeScript
- Express 5
- SQLite through `node:sqlite` (a file on disk, not an in-memory database)
- Zod for request bodies, bcrypt for passwords, JWT for auth
- Vitest and Supertest for the HTTP tests

## Database schema and normalisation

The schema lives in `src/db/schema.sql`.

| Table | Why it exists |
| --- | --- |
| `roles` | `user` and `admin` are reference data. `users.role` points at this table instead of accepting any string. |
| `users` | One row per account. Email is unique. The password is stored only as a hash. |
| `categories` | `concert`, `conference`, `sports`, and `theatre`. Events store `category_id`. |
| `events` | Code, name, venue, start time, ticket price in cents, seats available, and a `version` used as the optimistic-lock token. |
| `booking_statuses` | `confirmed` and `cancelled`. |
| `bookings` | The booking record required above. `unit_price_cents` is the price charged at booking time. |

This is in third normal form: category, role, and status are not repeated as unconstrained text on the rows that use them, and non-key columns describe the row's own key.

`bookings.total_price_cents` is stored on purpose, because the booking has to remember what was charged even if the event price later changes. A `CHECK` constraint requires `total_price_cents = unit_price_cents * tickets`, so the stored total cannot drift away from the unit price and the ticket count. Prices are integer cents so seat charges are not floating-point arithmetic.

## Concurrent bookings

Two people can book the last seats at the same time. The API supports both locks. Pass `?lock=optimistic` or `?lock=pessimistic` on book, cancel, and add-seats. The default is pessimistic.

**Pessimistic.** The handler opens `BEGIN IMMEDIATE` before it reads the seat count. SQLite then reserves the write lock, so the next booking waits instead of deciding from a stale count. SQLite has no `SELECT FOR UPDATE`; the immediate transaction is the pessimistic critical section. The seat update still requires `seats_available >= tickets`, and `seats_available` cannot go below zero.

**Optimistic.** The handler reads `events.version`, then later updates with `WHERE version = ? AND seats_available >= ?`. If another booking committed in between, the update changes zero rows, the transaction rolls back, and the handler reads the event again. The retry either books the seats that remain or returns the "not enough seats" error. Both the winner and the loser bump or observe `version`, including when the other request used the pessimistic path.

The concurrency tests spawn real worker threads against one database file. Each worker waits 200ms between the read and the write so the race actually happens. Selling one seat to two buyers, or five seats to eight buyers, ends with exactly the right number of confirmed tickets and zero seats left over.

## API

All `/api/events` and `/api/bookings` routes require `Authorization: Bearer <token>`.

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public | Create a user. A `role` field in the body is ignored. |
| `POST` | `/api/auth/login` | Public | Return a JWT. |
| `POST` | `/api/events` | Admin | Create an event. |
| `GET` | `/api/events` | User | List events that have not started. |
| `GET` | `/api/events/search` | User | Filter by `name`, `venue`, `category`, `from`, `to`, `minPrice`, `maxPrice`. |
| `PUT` | `/api/events/:id` | Admin | Update details. Send `version` to reject a stale edit. |
| `DELETE` | `/api/events/:id` | Admin | Delete an event that has no bookings. |
| `POST` | `/api/events/:id/book` | User | Body `{ "tickets": 2 }`. Decreases seats by that amount. |
| `POST` | `/api/events/:id/add-seats` | Admin | Body `{ "seats": 50 }`. |
| `GET` | `/api/bookings/me` | User | The signed-in user's bookings. |
| `POST` | `/api/bookings/:id/cancel` | Owner | Cancel before the event starts. |

Errors are JSON: `{ "error": "Not enough seats available. Requested 6 but only 5 remain." }`.

Create-event body:

```json
{
  "eventCode": "JAZZ-01",
  "name": "Jazz Night",
  "venue": "Town Hall",
  "category": "concert",
  "startsAt": "2026-07-01T18:00:00.000Z",
  "ticketPrice": 25,
  "seatsAvailable": 100
}
```

`ticketPrice` is a currency amount with at most two decimal places. `startsAt` is an ISO date-time. Search bounds `from` and `to` accept either a full timestamp or a `YYYY-MM-DD` date.

## Run

```bash
npm install
copy .env.example .env
npm run dev
```

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 8 characters) before the first start if you want an admin account. Registration always creates a normal user. `JWT_SECRET` should be a long random string outside local development. The database file defaults to `data/event-booking.sqlite`.

```bash
npm start
npm run typecheck
npm test
```

`npm run dev` listens on port 3000. `GET /health` returns `{ "status": "ok" }`.

## My AI Usage

I used Grok 4.7 in Cursor as a pair programmer while building this API.

- I used it to turn the business rules into a normalized schema: separate tables for roles, categories, and booking statuses, integer cents for money, and a version column for optimistic locking.
- I used it to draft the Express routes, Zod request checks, JWT login, and the Vitest cases for duplicate event codes, ticket limits, past events, cancellation, and price snapshots.
- I used it to compare optimistic and pessimistic locking on SQLite. The pessimistic path uses `BEGIN IMMEDIATE` because SQLite does not offer row-level `SELECT FOR UPDATE`. The optimistic path uses `events.version`. A throwaway script with two worker threads checked that a stale absolute seat write oversells, and that both locks do not.
- I used it to fix TypeScript errors from `node:sqlite` row types and from the test clock.

AI made the first draft of the modules and tests much faster, and it was useful for spelling out the race instead of hand-waving it. I did not treat that draft as done. The test suite is what decides whether a rule holds: seats must not change on a bad ticket count, a second cancellation must not return seats twice, and concurrent workers must not sell more tickets than seats. Those tests run against a real database file. Where the model was vague, the SQLite error codes and the worker results were the source of truth.
