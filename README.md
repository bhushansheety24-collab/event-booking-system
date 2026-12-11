# Event Booking System

Event booking application with an Express REST API and a React frontend. Accounts use JWT. Event, booking, and seat changes are stored in a SQLite file, and two bookings for the same seats cannot both succeed.

## Business rules

- Event codes are unique. Creating or renaming an event onto a code that already exists returns `409` and does not change the other event.
- A booking asks for a whole number of tickets, at least 1, and no more than the seats still available. Anything else returns `400` and the seat count stays as it was.
- An event whose start time is in the past, or exactly now, cannot be booked.
- A successful booking stores the user, the event, the ticket count, the unit price at that moment, the total (`unit price × tickets`), the booking time, and a status of `confirmed` or `cancelled`.
- Only the user who made a booking can cancel it, and only before the event starts. Cancellation marks it `cancelled`, puts the tickets back into the seats available, and a second cancellation is rejected.
- A client may send `Idempotency-Key` on a booking request. For the same user and key, the same event/ticket request returns the original booking; the same key with different booking details returns `409`. Omitting the header keeps the previous behaviour: each call creates a booking.

## Stack

**Backend**
- Node.js 22+ with TypeScript
- Express 5
- SQLite through `node:sqlite` (a file on disk, not an in-memory database)
- Zod for request bodies, bcrypt for passwords, JWT for auth
- Vitest and Supertest for automated tests

**Frontend (`frontend/`)**
- React 19
- TypeScript
- Vite
- React Router
- Tailwind CSS

## Backend architecture

- `src/app.ts` creates the Express app, applies JSON parsing/security headers, mounts routes, and registers the shared error handler.
- `src/server.ts` loads config, opens the SQLite database, runs migrations, seeds the admin user (when configured), and starts the HTTP server.
- `src/modules/*` contains feature routes and services (auth, events, bookings). Routes validate input and map HTTP concerns; services implement business rules and database transactions.
- `src/db/` contains database opening/migration/schema code (`connection.ts`, `migrate.ts`, `schema.sql`).
- `src/middleware/auth.ts` enforces JWT authentication and admin authorization.
- `src/http.ts` and `src/errors.ts` provide request parsing and consistent JSON error responses.
- `src/config.ts` and `src/clock.ts` centralize environment configuration and time handling.

## Database schema and normalisation

The schema lives in `src/db/schema.sql`.

| Table | Why it exists |
| --- | --- |
| `roles` | `user` and `admin` are reference data. `users.role` points at this table instead of accepting any string. |
| `users` | One row per account. Email is unique. The password is stored only as a hash. |
| `categories` | `concert`, `conference`, `sports`, and `theatre`. Events store `category_id`. |
| `events` | Code, name, venue, start time, ticket price in cents, seats still available, `seat_capacity`, and a `version` used as the optimistic-lock token. |
| `booking_statuses` | `confirmed` and `cancelled`. |
| `bookings` | The booking record required above. `unit_price_cents` is the price charged at booking time. |
| `idempotency_keys` | Optional booking key, scoped to one user, with the request fingerprint and the booking it created. |

This is in third normal form: category, role, and status are not repeated as unconstrained text on the rows that use them, and non-key columns describe the row's own key.

`bookings.total_price_cents` is stored on purpose, because the booking has to remember what was charged even if the event price later changes. A `CHECK` constraint requires `total_price_cents = unit_price_cents * tickets`, so the stored total cannot drift away from the unit price and the ticket count. Prices are integer cents so seat charges are not floating-point arithmetic.

`seat_capacity` is the total number of seats the event may sell. `seats_available` is what remains. Adding seats increases both. A trigger rejects a confirmed booking whose tickets would push the confirmed total above `seat_capacity`. Databases created before that column existed are altered in place: existing events and bookings stay, and capacity is filled from the free seats plus the tickets already confirmed.

### SQLite runtime settings

The database connection (`src/db/connection.ts`) enables:
- Foreign key enforcement (`PRAGMA foreign_keys = ON`).
- `PRAGMA synchronous = FULL`.
- WAL journal mode for file-backed databases (`PRAGMA journal_mode = WAL`), which lets readers proceed while one writer holds a transaction.
- A configurable busy timeout (`SQLITE_BUSY_TIMEOUT_MS`, default `8000` ms). The same value is passed to `node:sqlite` and applied as `PRAGMA busy_timeout`.

## Concurrent bookings

Two people can book the last seats at the same time. The API supports both locks. Pass `?lock=optimistic` or `?lock=pessimistic` on book, cancel, and add-seats. The default is pessimistic.

**Pessimistic.** The handler opens `BEGIN IMMEDIATE` before it reads the seat count. SQLite then reserves the write lock, so the next booking waits instead of deciding from a stale count. SQLite has no `SELECT FOR UPDATE`; the immediate transaction is the pessimistic critical section. The seat update still requires `seats_available >= tickets`, and `seats_available` cannot go below zero.

**Optimistic.** The handler reads `events.version`, then later updates with `WHERE version = ? AND seats_available >= ?`. If another booking committed in between, the update changes zero rows, the transaction rolls back, and the handler reads the event again. The retry either books the seats that remain or returns the "not enough seats" error. Both the winner and the loser bump or observe `version`, including when the other request used the pessimistic path.

The concurrency tests spawn real worker threads against one database file and then read the booking rows, the ticket total, and the seats left. Smaller races wait between the version read and the write. Fifty buyers for one seat do not. The file uses `PRAGMA synchronous = FULL`. If a writer cannot get the lock before the busy timeout, the API returns `503` with `Retry-After: 1`. If an optimistic update still conflicts after its retries, the API returns `409`.

## API

All `/api/events` and `/api/bookings` routes require `Authorization: Bearer <token>`.

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Health check. Returns `{ "status": "ok" }`. |
| `POST` | `/api/auth/register` | Public | Create a user. A `role` field in the body is ignored. |
| `POST` | `/api/auth/login` | Public | Return a JWT. |
| `POST` | `/api/events` | Admin | Create an event. |
| `GET` | `/api/events` | User | List events that have not started. |
| `GET` | `/api/events/search` | User | Filter by `name`, `venue`, `category`, `from`, `to`, `minPrice`, `maxPrice`. |
| `PUT` | `/api/events/:id` | Admin | Update details. Send `version` to reject a stale edit. |
| `DELETE` | `/api/events/:id` | Admin | Delete an event that has no bookings. |
| `POST` | `/api/events/:id/book` | User | Body `{ "tickets": 2 }`. Decreases seats by that amount. Optional `Idempotency-Key` header. |
| `POST` | `/api/events/:id/add-seats` | Admin | Body `{ "seats": 50 }`. |
| `GET` | `/api/bookings/me` | User | The signed-in user's bookings. |
| `POST` | `/api/bookings/:id/cancel` | Owner | Cancel before the event starts. |

Errors are JSON: `{ "error": "Not enough seats available. Requested 6 but only 5 remain." }`

### Idempotency behavior (booking)

For `POST /api/events/:id/book`, a client may send an `Idempotency-Key` header (1-255 characters):
- New booking (key not seen for that user): returns `201` with the created booking.
- Replay (same user, same key, same booking details): returns `200` with the original booking.
- Conflicting reuse (same user/key, different booking details): returns `409`.

### Important error status codes

- `400` — invalid request (validation, malformed IDs, invalid query/body values).
- `401` — missing/invalid authentication.
- `403` — authenticated but not allowed (for example, admin-only action or cancelling another user's booking).
- `404` — resource not found.
- `409` — conflict (duplicate event code, stale version/conflict, idempotency key reuse conflict, insufficient seats in conflict cases, etc.).
- `503` — temporary lock contention / database busy timeout (includes `Retry-After: 1` when booking/event locks cannot be acquired in time).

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

## Setup

### Backend

```bash
npm install
```

Create a local `.env` file from the example:

```bash
# Windows (PowerShell / CMD)
copy .env.example .env
```

```bash
# macOS / Linux
cp .env.example .env
```

Start the API:

```bash
npm run dev
```

`npm run dev` listens on port `3001` by default (or `PORT` from `.env`). `GET /health` returns `{ "status": "ok" }`.

### Frontend

The React app lives in `frontend/` and proxies `/api` to port `3001` by default.

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. If port `3001` is already taken, start the API with `PORT=3002` and the frontend with `API_PORT=3002`.

Frontend commands (run inside `frontend/`):

```bash
npm run dev      # Start Vite dev server
npm run build    # Type-check and build for production
npm run lint     # Run Oxlint
npm run preview  # Preview the production build
```

## Environment variables

Backend (`.env`, see `.env.example`):

| Variable | Purpose | Default / example |
| --- | --- | --- |
| `PORT` | API listen port | `3001` |
| `JWT_SECRET` | Secret used to sign/verify JWTs | `replace-with-a-long-random-string` (example) |
| `DATABASE_PATH` | SQLite database file path | `data/event-booking.sqlite` |
| `SQLITE_BUSY_TIMEOUT_MS` | SQLite busy timeout in milliseconds (also passed to `node:sqlite`) | `8000` |
| `ADMIN_EMAIL` | Admin account email for startup seeding | `admin@example.com` (example) |
| `ADMIN_PASSWORD` | Admin account password for startup seeding | `change-me-please` (example) |
| `ADMIN_NAME` | Admin display name for startup seeding | `Administrator` |

Notes:
- Admin seeding runs on startup only when both `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set. The admin password must be at least 8 characters.
- When `NODE_ENV=production`, the API refuses to start if `JWT_SECRET` is still `dev-only-change-me`.
- Registration always creates a normal user.

Frontend (`frontend/.env`, see `frontend/.env.example`):

| Variable | Purpose |
| --- | --- |
| `VITE_SITE_URL` | Public site origin (no trailing slash) used for canonical/OG URLs, `robots.txt`, and `sitemap.xml` during frontend build/dev site metadata generation. |
| `API_PORT` | Backend port used by the Vite dev/preview proxy for `/api` (defaults to `3001` if unset). |

## Production and SEO

No domain is attached to this repository. To publish it on your own host:

1. Create a DNS `A` or `CNAME` record for the hostname you want, pointing at the machine that will serve the frontend.
2. Serve `frontend/dist` as the site root, and send every unknown path to `index.html` so client-side routes such as `/events/jazz-20` load the app.
3. Proxy `/api` to this API process. Keep the API off the public internet except through that proxy if you can.
4. Set `JWT_SECRET` to a long random string. When `NODE_ENV=production`, the API refuses to start if the secret is still `dev-only-change-me`.
5. Before `npm run build` in `frontend`, set `VITE_SITE_URL` to the public origin with no trailing slash, for example `https://tickets.example.com`. Canonical URLs, Open Graph URLs, `robots.txt`, and `sitemap.xml` use that origin. If it is unset, they use the origin of the page that is open.
6. Serve the built files over HTTPS. The app does not request or store a certificate.

`sitemap.xml` lists the public home page only. Event, booking, login, and admin screens require an account, so `robots.txt` asks crawlers not to index them. The home page uses Organization and WebSite structured data. An event page uses Event structured data for a signed-in guest. There is no LocalBusiness markup, because Front Row is not a venue with an address. There is no share image, because events have no photo in the API.

## Testing

Backend test commands:

```bash
npm run typecheck
npm test
npm run test:watch
```

The automated backend tests (Vitest, with Supertest for HTTP routes) use real SQLite databases/files and cover these areas:
- Authentication (`tests/auth.test.ts`): registration/login, duplicate email handling, role escalation protection, token requirements, and basic auth response behavior.
- Bookings (`tests/bookings.test.ts`): ticket validation, past-event rejection, booking price snapshots, cancellation rules, seat restoration rules, admin seat additions, and booking-related permissions.
- Capacity (`tests/capacity.test.ts`): seat-capacity constraints and related booking/event capacity behavior.
- Idempotency (`tests/idempotency.test.ts`): idempotent booking replay and conflicting key reuse behavior.
- Concurrency (`tests/concurrency.test.ts`): concurrent booking/seat-change races using worker threads and real database files.
- Reliability (`tests/reliability.test.ts`): lock contention/busy-timeout handling and retry-related reliability behavior.
- Events (`tests/events.test.ts`): event creation/update/search/list/delete rules and validation.
- Schema (`tests/schema.test.ts`): normalized schema constraints and expected columns/indexed behavior.

Current verified result in this workspace (not a permanent test count): `8` test files passed, `35` tests passed (`npm test`), and `npm run typecheck` passed.

## My AI Usage

I used Grok 4.7 through Cursor as a development assistant while working on this project.

- It assisted with backend implementation work (Express routes/services, validation, SQLite schema/migration ideas, and booking-lock/idempotency flows) and with frontend work (React/Vite UI integration and debugging).
- It helped draft and debug automated tests, including cases around booking rules, concurrency, idempotency, and reliability/lock contention.
- I reviewed the generated changes, adjusted them where needed, and verified functionality myself by running the application and executing project checks/tests (including `npm run typecheck` and `npm test`).

AI was useful for speeding up drafts and exploring edge cases, but I did not treat generated output as automatically correct. I used the actual code behavior, SQLite constraints/errors, and test results as the final check. I am not claiming that every feature was developed test-first.