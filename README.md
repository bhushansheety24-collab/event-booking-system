# Event Booking System

Event booking application with an Express REST API and a React frontend. The frontend is branded **Front Row**. Accounts use JWT. Event, booking, and seat changes are stored in a SQLite file, and two bookings for the same seats cannot both succeed.

[![Node.js >=22.13](https://img.shields.io/badge/node-%3E%3D22.13-339933?logo=nodedotjs&logoColor=white)](package.json)
[![TypeScript](https://img.shields.io/badge/language-TypeScript-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![Tests: 121 passed, 4 expected failures](https://img.shields.io/badge/tests-121%20passed%20%2B%204%20expected%20failures-brightgreen)](#verified-results)

The test badge is a fixed summary of the recorded run in [Verified results](#verified-results), not a live CI status.

## Contents

- [Quick start](#quick-start)
- [Business rules](#business-rules)
- [Stack](#stack)
- [Application screenshots](#application-screenshots)
- [Backend architecture](#backend-architecture)
- [Database schema and normalisation](#database-schema-and-normalisation)
- [Concurrent bookings](#concurrent-bookings)
- [API](#api)
- [Setup](#setup)
- [Environment variables](#environment-variables)
- [Production and SEO](#production-and-seo)
- [Testing](#testing)
- [My AI usage](#my-ai-usage)

## Quick start

You need Node.js 22.13 or later.

```bash
git clone https://github.com/bhushansheety24-collab/event-booking-system.git
cd event-booking-system
npm install
```

Create a local `.env` file from the example, then set your own `JWT_SECRET` and `ADMIN_PASSWORD` in it:

```bash
# macOS / Linux
cp .env.example .env
```

```bash
# Windows (PowerShell / CMD)
copy .env.example .env
```

Start the API on port `3001`:

```bash
npm run dev
```

`npm run dev` does not read `.env` by itself. Without it, the API uses its built-in defaults (port `3001`, database `data/event-booking.sqlite`) and creates no admin account. To start it with the values from `.env`, including the admin account, use Node's `--env-file` option instead:

```bash
npx tsx watch --env-file=.env src/server.ts
```

In a second terminal, start the frontend on port `5173`:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

- **Admin:** log in with the `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env`. The API creates that admin account at startup when both values are set and the password has at least 8 characters, so start it with the `--env-file` command above. Admins see an **Admin** link for managing events.
- **Normal users:** choose **Create an account** in the app. Registration always creates a normal user.

## Business rules

- Event codes are unique. Creating or renaming an event onto a code that already exists returns `409` and does not change the other event.
- A booking asks for a whole number of tickets, at least 1, and no more than the seats still available. Anything else returns `400` and the seat count stays as it was.
- An event whose start time is in the past, or exactly now, cannot be booked.
- A successful booking stores the user, the event, the ticket count, the unit price at that moment, the total (`unit price × tickets`), the booking time, and a status of `confirmed` or `cancelled`.
- Only the user who made a booking can cancel it, and only before the event starts. Cancellation marks it `cancelled`, puts the tickets back into the seats available, and a second cancellation is rejected.
- A client may send `Idempotency-Key` on a booking request. For the same user and key, the same event/ticket request returns the original booking; the same key with different booking details returns `409`. Omitting the header keeps the previous behaviour: each call creates a booking.

## Stack

**Backend**
- Node.js 22.13+ with TypeScript
- Express 5
- SQLite through `node:sqlite` (a file on disk, not an in-memory database)
- Zod for request bodies, `bcryptjs` for password hashing, JWT (`jsonwebtoken`) for auth
- Vitest and Supertest for automated tests

**Frontend (`frontend/`)**
- React 19
- TypeScript
- Vite
- React Router
- Tailwind CSS

## Application screenshots

These screenshots come from the running application: the API and the production build of the frontend, driven in Chromium. The events, the guest account (Asha Rao) and the bookings are sample data, entered through the app's own API and screens on a temporary database. Times are shown in India time. All 10 images are in [`docs/screenshots/`](docs/screenshots/).

### Landing page

![Landing page for signed-out visitors, with Log in and Create an account buttons](docs/screenshots/01-landing.png)

### Create an account

![Registration form filled in with a name, email and hidden password](docs/screenshots/02-register.png)

### Log in

![Login form with email and hidden password](docs/screenshots/03-login.png)

### Events list

Search, category, availability and date-sort filters. A sold-out event shows a disabled button.

![Events list with five upcoming events, one of them sold out](docs/screenshots/04-events.png)

### Event details

![Details page for Monsoon Jazz Evening showing date, venue, price and seats left](docs/screenshots/05-event-details.png)

### Booking dialog

The dialog shows the total for the chosen number of tickets before the booking is sent.

![Booking dialog with 2 tickets selected and a total of ₹2,998.00](docs/screenshots/06-booking-dialog.png)

### Booking confirmed

![Confirmation message "Booked 2 tickets for ₹2,998.00" and seats left reduced from 120 to 118](docs/screenshots/07-booking-confirmed.png)

### My bookings

One confirmed booking that can still be cancelled, and one cancelled booking.

![My bookings table with one confirmed and one cancelled booking](docs/screenshots/08-my-bookings.png)

### Admin: manage events

![Admin page with the add-event form and a table of events with Edit, Add seats and Delete actions](docs/screenshots/09-admin-dashboard.png)

### Mobile view (390 px wide)

<img src="docs/screenshots/10-mobile-events.png" alt="Events list on a 390 px wide mobile screen" width="320">

## Backend architecture

```mermaid
flowchart LR
    FE["React frontend (Front Row)<br/>Vite proxies /api"] --> APP["Express app<br/>security headers, JSON body parser"]
    APP --> AUTHR["/api/auth routes<br/>register, login"]
    APP --> MW["Auth middleware<br/>JWT (requireAuth), admin check (requireAdmin)"]
    MW --> ROUTES["/api/events and /api/bookings routes"]
    AUTHR --> ZOD["Zod validation<br/>(parseBody)"]
    ROUTES --> ZOD
    ZOD --> SVC["Services<br/>business rules, optimistic and pessimistic locks, idempotency"]
    SVC --> DB[("SQLite file via node:sqlite<br/>WAL, foreign keys, synchronous=FULL")]
```

`/api/auth` routes are public. Every `/api/events` and `/api/bookings` request passes the JWT check before its body is validated, and admin-only routes also pass the admin check.

- `src/app.ts` creates the Express app, applies JSON parsing/security headers, mounts routes, and registers the shared error handler.
- `src/server.ts` loads config, opens the SQLite database, runs migrations, seeds the admin user (when configured), and starts the HTTP server.
- `src/modules/*` contains feature routes and services (auth, events, bookings). Routes validate input and map HTTP concerns; services implement business rules and database transactions.
- `src/db/` contains database opening/migration/schema code (`connection.ts`, `migrate.ts`, `schema.sql`).
- `src/middleware/auth.ts` enforces JWT authentication and admin authorization.
- `src/http.ts` and `src/errors.ts` provide request parsing and consistent JSON error responses.
- `src/config.ts` and `src/clock.ts` centralize environment configuration and time handling.

## Database schema and normalisation

The schema lives in `src/db/schema.sql`.

```mermaid
erDiagram
    roles ||--o{ users : "role"
    categories ||--o{ events : "category_id"
    users ||--o{ bookings : "user_id"
    events ||--o{ bookings : "event_id"
    booking_statuses ||--o{ bookings : "status"
    users ||--o{ idempotency_keys : "user_id"
    bookings ||--o{ idempotency_keys : "booking_id"

    roles {
        TEXT name PK
    }
    users {
        INTEGER id PK
        TEXT email UK
        TEXT password_hash
        TEXT name
        TEXT role FK
        TEXT created_at
    }
    categories {
        INTEGER id PK
        TEXT name UK
    }
    events {
        INTEGER id PK
        TEXT event_code UK
        TEXT name
        TEXT venue
        INTEGER category_id FK
        TEXT starts_at
        INTEGER ticket_price_cents
        INTEGER seats_available
        INTEGER seat_capacity
        INTEGER version "optimistic-lock token"
        TEXT created_at
        TEXT updated_at
    }
    booking_statuses {
        TEXT code PK
    }
    bookings {
        INTEGER id PK
        INTEGER user_id FK
        INTEGER event_id FK
        INTEGER tickets
        INTEGER unit_price_cents
        INTEGER total_price_cents "unit_price_cents x tickets"
        TEXT booked_at
        TEXT status FK
        TEXT cancelled_at
    }
    idempotency_keys {
        INTEGER id PK
        INTEGER user_id FK "unique with idempotency_key"
        TEXT idempotency_key
        TEXT request_hash
        INTEGER booking_id FK
        TEXT created_at
    }
```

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
- `413` — request body larger than the JSON parser's 100 kB limit.
- `415` — request body sent in an unsupported encoding or charset.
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

`npm run dev` listens on port `3001` by default. It does not read `.env`; to use the values in `.env`, start the API with `npx tsx watch --env-file=.env src/server.ts`. `GET /health` returns `{ "status": "ok" }`.

### Frontend

The React app lives in `frontend/` and proxies `/api` to port `3001` by default.

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

If port `3001` is already taken, run the API on another port and point the frontend's proxy at it. In bash (macOS / Linux):

```bash
PORT=3002 npm run dev                  # API, in the project root
API_PORT=3002 npm run dev              # frontend, in frontend/
```

In PowerShell (Windows):

```powershell
$env:PORT=3002; npm run dev            # API, in the project root
$env:API_PORT=3002; npm run dev        # frontend, in frontend/
```

You can also set `PORT=3002` in `.env` and start the API with `npx tsx watch --env-file=.env src/server.ts`.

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
- Registration passwords must be 8–72 characters and at most 72 bytes in UTF-8. bcrypt reads only the first 72 bytes, so a longer password would be cut short without warning.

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

A QA pass added six more test files. Each test title starts with an ID such as `AUTH-04` that the test report refers to.
- `tests/qa-auth.test.ts` (13 tests): registration and login validation, the 72-byte password limit, token tampering and expiry, and admin-only actions.
- `tests/qa-events.test.ts` (20 tests): event validation, listing, search filters, updates with version checks, deletion, and adding seats.
- `tests/qa-bookings.test.ts` (21 tests): booking rules, idempotency replay and conflicts, and cancellation with both lock modes.
- `tests/qa-concurrency.test.ts` (7 tests): multi-ticket races, simultaneous cancels, interleaved book and cancel, an HTTP burst, and `503` with `Retry-After` while another connection holds the write lock.
- `tests/qa-integrity.test.ts` (10 tests): constraints, triggers, foreign keys, migrations, and the seat ledger checked against the database file.
- `tests/qa-api-security.test.ts` (19 tests): JSON error contract, body limits, headers, CORS, route ids, and startup configuration.

### Verified results

Recorded on 2026-12-12 on Linux with Node.js v22.23.5. The logs are in `docs/evidence/`.

| Check | Command | Result |
| --- | --- | --- |
| Backend tests | `npm test` | 14 files passed; 121 passed, 4 expected failures (125 tests) |
| Type check | `npm run typecheck` | Passed, no errors |
| Frontend build | `cd frontend && npm run build` | Passed |
| Frontend lint | `cd frontend && npm run lint` | Passed: 0 errors, 8 warnings (all present before the QA pass) |
| Browser end-to-end | `node tests/e2e/frontend.e2e.mjs` | 42 of 42 checks passed in Chromium at desktop, tablet, and mobile sizes |
| Dependency audit | `npm audit` (root and `frontend/`) | 0 vulnerabilities |

The 4 expected failures are tests written with `it.fails()`. Each one asserts the correct behaviour for a known open defect, so it fails until the defect is fixed. When a fix lands, change `it.fails()` to `it()`.

### Test report

Open [`docs/test-report.html`](docs/test-report.html) in a browser. It is a single file that works offline. It lists 174 test cases with search, filters, expandable details, and export to CSV or JSON. The 174 are catalog cases, not individual tests: the 125 Vitest tests and 42 browser checks map onto them, and some tests count toward more than one case. [`docs/testing-notes.md`](docs/testing-notes.md#how-the-counts-relate) explains how the numbers relate.

| Total | Passed | Failed | Blocked | Not run | Not applicable | Pass rate |
| --- | --- | --- | --- | --- | --- | --- |
| 174 | 156 | 5 | 0 | 4 | 9 | 96.9% |

The pass rate is passed ÷ (passed + failed), so it excludes the 13 cases that were not run or do not apply. The 5 failures are open defects, and the 9 not-applicable cases cover features the app does not have, such as logout that revokes the token, pagination, refunds, and rate limiting. The 4 cases not run need tools or devices outside this setup: a load benchmark, other browser engines, an assistive-technology audit, and real phones.

- [`docs/test-results.json`](docs/test-results.json) holds the data the report is built from.
- [`docs/test-cases.md`](docs/test-cases.md) lists every case as a table.
- [`docs/testing-notes.md`](docs/testing-notes.md) covers method, conventions, and limits.

To rebuild all three files after a new run, use `node docs/scripts/build-report.mjs`.

Defects fixed during the QA pass:

| ID | Defect |
| --- | --- |
| DEF-01 | A request body over 100 kB returned `500` instead of `413`. |
| DEF-02 | An unsupported charset returned `500` instead of `415`. |
| DEF-04 | A password over 72 bytes was cut short by bcrypt without warning, so a different password sharing those bytes could log in. |
| DEF-08 | After logging in, the user went to the home page instead of the protected page they had asked for. |

Open defects, each covered by an expected-failure test or a screenshot review:

| ID | Defect |
| --- | --- |
| DEF-03 | A valid token for a user who no longer exists causes a `500` when booking instead of a `401`. |
| DEF-05 | Event dates are parsed leniently: `"1"` becomes 1 January 2001, in the server's time zone. |
| DEF-06 | Seat capacity has no upper bound (`1e300` is accepted). |
| DEF-07 | Unknown `/api` routes return Express's HTML 404 page instead of JSON. |
| DEF-09 | My bookings shows an empty table header under "No bookings yet". |

### Browser end-to-end tests

`tests/e2e/frontend.e2e.mjs` drives the built frontend with Playwright in Chromium. It is not part of `npm test`. It creates users, events, and bookings, so run it against a throwaway database, and delete that database when you are done. It needs the `playwright` package and a Chromium browser. The steps to start the API, serve the frontend, and run the checks are in [`docs/testing-notes.md`](docs/testing-notes.md#browser-end-to-end-run). The 24 screenshots from the recorded run are in [`docs/evidence/screenshots/`](docs/evidence/screenshots/).

## My AI usage

I used Grok 4.7 through Cursor as a development assistant while working on this project.

- It assisted with backend implementation work (Express routes/services, validation, SQLite schema/migration ideas, and booking-lock/idempotency flows) and with frontend work (React/Vite UI integration and debugging).
- It helped draft and debug automated tests, including cases around booking rules, concurrency, idempotency, and reliability/lock contention.
- I reviewed the generated changes, adjusted them where needed, and verified functionality myself by running the application and executing project checks/tests (including `npm run typecheck` and `npm test`).

AI was useful for speeding up drafts and exploring edge cases, but I did not treat generated output as automatically correct. I used the actual code behavior, SQLite constraints/errors, and test results as the final check. I am not claiming that every feature was developed test-first.

### Claude Code (QA and testing pass)

After the original submission, I used Claude Code, Anthropic's coding agent, for a separate QA and testing pass on the `testing-and-test-report` branch. That branch has since been merged into `main` (pull request #1). I set the scope and the rules: work only on that branch, keep the application's behaviour, report no result that was not actually run, and commit or push nothing without my approval. I reviewed the results before approving the README changes.

In that pass, Claude Code:

- Read the source code and wrote a test plan of 174 catalog cases covering authentication, events, booking, concurrency, idempotency, cancellation, database integrity, the frontend, and API security. Features the app does not have are marked not applicable, and checks it could not perform are marked not run.
- Added 90 Vitest tests in six `tests/qa-*.test.ts` files plus a worker helper, and a Playwright browser script (`tests/e2e/frontend.e2e.mjs`) with 42 checks. It ran these with the existing 35 tests, the type check, the frontend build, lint, and `npm audit`.
- Found nine defects through exploratory requests and the new tests.
  - It fixed four with small changes to `src/http.ts`, `src/modules/auth/auth.routes.ts`, and `frontend/src/pages/AuthPages.tsx`. Each fix was shown failing before the change and passing after it.
  - The other five are open and documented, each with an expected-failure test or a screenshot.
- Broke the code on purpose four times to confirm that the new tests catch regressions; a test failed each time.
- Wrote the report generator and produced `docs/test-report.html`, `docs/test-results.json`, `docs/test-cases.md`, and `docs/testing-notes.md`.
- Drafted the README changes from that pass: the `413` and `415` status codes, the password byte limit, the Testing section, and this Claude Code entry.

Limits of that pass:

- The three manual test cases are Claude Code's review of screenshots from the browser run. No person and no physical device was involved.
- Every reported status comes from a recorded run, and the logs are in `docs/evidence/`.
- Claude Code did not write the original application; that was the earlier work described above.

### ChatGPT (guidance, debugging help, and documentation)

I also used ChatGPT as an assistant during the project. I used it for:

- general guidance on approaching the project;
- help debugging problems I ran into;
- improving the README;
- preparing for the assessment.

The share links for these ChatGPT conversations are in [`prompts/chatgpt/share-links.md`](prompts/chatgpt/share-links.md).
