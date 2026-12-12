# Test cases

Generated 2026-12-12T09:27:34.486Z by `docs/scripts/build-report.mjs`. Do not edit by hand: change `docs/scripts/test-catalog.mjs` or re-run the tests, then rebuild.
Statuses come from `docs/test-results.json`.

**174 cases** — 156 passed, 5 failed, 0 blocked, 4 not run, 9 not applicable. Pass rate 96.9% of 161 executed cases.

| Category | Total | Pass | Fail | Blocked | Not run | N/A |
|---|---:|---:|---:|---:|---:|---:|
| Authentication | 18 | 16 | 0 | 0 | 0 | 2 |
| Event management | 28 | 24 | 2 | 0 | 0 | 2 |
| Booking | 10 | 10 | 0 | 0 | 0 | 0 |
| Seat capacity & concurrency | 14 | 13 | 0 | 0 | 1 | 0 |
| Idempotency | 15 | 14 | 0 | 0 | 0 | 1 |
| Cancellation | 8 | 7 | 0 | 0 | 0 | 1 |
| Database integrity | 11 | 11 | 0 | 0 | 0 | 0 |
| Frontend (browser) | 48 | 43 | 1 | 0 | 3 | 1 |
| API & security | 22 | 18 | 2 | 0 | 0 | 2 |

## Authentication

| ID | Scenario | Expected | Actual | Status | Type | Evidence |
|---|---|---|---|---|---|---|
| TC-AUTH-001 | Register with valid details | 201; email lower-cased; role forced to "user"; no password in the body. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/auth.test.ts |
| TC-AUTH-002 | Register with a duplicate email (including different letter case) | 409 "An account with this email already exists"; no second user row. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/auth.test.ts, tests/qa-auth.test.ts |
| TC-AUTH-003 | Register with an invalid email | 400 "A valid email is required" for each; users table stays empty. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-auth.test.ts |
| TC-AUTH-004 | Register with missing required fields | 400 for each; "Name is required" for the blank name. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-auth.test.ts |
| TC-AUTH-005 | Weak password: length rule at the 7 / 8 / 72 / 73 character boundaries | 7 → 400 "at least 8"; 8 and 72 → 201; 73 → 400 "at most 72". | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/auth.test.ts, tests/qa-auth.test.ts |
| TC-AUTH-006 | Multibyte password longer than 72 bytes (bcrypt truncation) (DEF-04) | Over-long password rejected with 400; the fitting password logs in; the variant gets 401. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-auth.test.ts |
| TC-AUTH-007 | Login with valid credentials | 200 with a JWT and the public user object. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/auth.test.ts |
| TC-AUTH-008 | Login with an incorrect password | 401 "Invalid email or password"; no token. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/auth.test.ts |
| TC-AUTH-009 | Login with an unregistered email (no account enumeration) | Both 401 with an identical body. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-auth.test.ts |
| TC-AUTH-010 | Login body validation and case-insensitive email | 400 for the invalid bodies; 200 for the upper-case email. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-auth.test.ts |
| TC-AUTH-011 | Access protected routes without a token | 401 "Authentication required" on every route. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/auth.test.ts, tests/qa-auth.test.ts |
| TC-AUTH-012 | Access protected routes with invalid, forged, or tampered tokens | 401 "Invalid or expired token" for each. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/auth.test.ts, tests/qa-auth.test.ts |
| TC-AUTH-013 | Token expiration | exp − iat = 7 days; the expired token gets 401. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-auth.test.ts |
| TC-AUTH-014 | Authorization header must use the exact "Bearer <token>" scheme | 401 for each; 200 for "Bearer <token>". | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-auth.test.ts |
| TC-AUTH-015 | Normal user is forbidden from every admin action | 403 "Only admins can perform this action"; event row unchanged; no new event. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/auth.test.ts, tests/qa-auth.test.ts |
| TC-AUTH-016 | Admin can perform every admin action | 201, 200, 200, 204. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-auth.test.ts |
| TC-AUTH-017 | Server-side logout / token revocation | — | Not applicable: Not implemented. Tokens are stateless JWTs valid for 7 days; logout only clears localStorage in the browser (checked in TC-FE-008). | **NOT APPLICABLE** | Not applicable |  |
| TC-AUTH-018 | Password reset and email verification | — | Not applicable: Not implemented in the API or the frontend. | **NOT APPLICABLE** | Not applicable |  |

## Event management

| ID | Scenario | Expected | Actual | Status | Type | Evidence |
|---|---|---|---|---|---|---|
| TC-EVT-001 | Fetch all upcoming events | Only future events, ordered by start time; started events excluded; DTO fields complete. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/events.test.ts, tests/qa-events.test.ts |
| TC-EVT-002 | Fetch events when none are upcoming | 200 {"events": []}. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-003 | Fetch an individual event (by code, the way the event page does) | With from=1970-01-01 past and future events are returned; without it, only upcoming. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-004 | Fetch an individual event via GET /api/events/:id | — | Not applicable: No such endpoint exists. GET /api/events/123 falls through to the Express HTML 404 (see DEF-07). The frontend loads one event by searching from 1970-01-01 and matching the code (TC-EVT-003, TC-FE-019). | **NOT APPLICABLE** | Not applicable |  |
| TC-EVT-005 | Search by name, venue, category, date range, and price range | Each search returns exactly the matching event codes. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/events.test.ts |
| TC-EVT-006 | Search is case-insensitive and treats % and _ literally | Only literal matches; case ignored. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-007 | Search rejects invalid filters | 400 with an error string for each. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-008 | Search with no matches | 200 with an empty list. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-009 | Create an event as admin | 201 with eventCode, category, price, seats, version 1. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/events.test.ts |
| TC-EVT-010 | Create an event as a normal user | 403; no event created. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/events.test.ts |
| TC-EVT-011 | Update an event; stale version is rejected | Stale → 409; current → 200 with version 2. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/events.test.ts |
| TC-EVT-012 | Partial update changes only sent fields and cannot change seats | Only sent fields change; version bumps; seatsAvailable stays 100. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-013 | Update with invalid payloads | 400 for each; row unchanged. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-014 | Delete an event without bookings | 204; event no longer listed. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/events.test.ts |
| TC-EVT-015 | Delete an event that has bookings (confirmed or only cancelled) | 409 "Cannot delete an event that has bookings" in both cases. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts, tests/qa-events.test.ts |
| TC-EVT-016 | Create with missing fields | 400 for each; no event created. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-017 | Event code format, name and venue length limits | 400 for the invalid ones; 201 at the boundaries. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-018 | Unknown category and duplicate event code | 400 "Unknown category"; 409 duplicate code. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/events.test.ts |
| TC-EVT-019 | Ticket price validation | 400 for invalid; 0 and 0.1 accepted and stored as 0 and 10 cents. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-020 | Negative, fractional, or non-numeric seat capacity | 400 "Seats available must be a whole number of at least 0". | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-021 | Zero seat capacity | 201 for create; booking 400 "only 0 remain". | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-022 | Unrealistically large seat capacity (1e300) (DEF-06) | 400 (an upper bound is enforced). | 201 Created; seatsAvailable returned as 1e+300 and stored as a REAL in an INTEGER column. | **FAIL** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-023 | Invalid event date | 400 for each. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-024 | Ambiguous non-ISO event date ("1") (DEF-05) | 400 (only ISO-8601 accepted). | 201 Created; the lenient JavaScript Date parser stored 2001-01-01T00:00:00.000Z (test machine in UTC). The value depends on the server time zone: the same request stores 2001-01-01T05:00:00.000Z under TZ=America/New_York. | **FAIL** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-025 | Event time is normalised to UTC | Stored and returned as 2026-07-01T18:00:00.000Z. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-026 | Event not found | 404 "Event not found" for each. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-events.test.ts |
| TC-EVT-027 | Admin adds seats; user cannot; invalid amounts rejected | User 403; admin 200 and seats grow; invalid 400 with seats and capacity unchanged. | As expected. 1 test passed; 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts, tests/qa-events.test.ts, tests/capacity.test.ts |
| TC-EVT-028 | Pagination of event lists | — | Not applicable: Not implemented. GET /api/events and /search return every matching row. | **NOT APPLICABLE** | Not applicable |  |

## Booking

| ID | Scenario | Expected | Actual | Status | Type | Evidence |
|---|---|---|---|---|---|---|
| TC-BKG-001 | Book an event with valid details (pessimistic and optimistic locks) | 201; unitPrice 25, totalPrice 50, status confirmed, seats 10 → 8. | As expected. 2 tests passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts |
| TC-BKG-002 | Book multiple tickets; total calculated in cents | unitPrice 19.99, totalPrice 59.97; DB stores 1999 and 5997 cents. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-BKG-003 | Book with insufficient seats | 400 "Requested 4 but only 3 remain"; seats and version unchanged. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-BKG-004 | Book a sold-out event | First 201 (seats 0); second 400 "only 0 remain". | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts, tests/concurrency.test.ts |
| TC-BKG-005 | Book an event that has already started | 400 "already started" for both; no booking row. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts, tests/qa-bookings.test.ts |
| TC-BKG-006 | Book with zero, negative, or fractional tickets, or more than remain | 400 for each; seats stay 5; no bookings. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts |
| TC-BKG-007 | Book with missing or wrongly typed tickets | 400 "Tickets must be a whole number of at least 1"; nothing booked. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-BKG-008 | Booking price snapshot survives a later price change | Existing and replayed bookings keep the old price; a new booking uses the new price. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts, tests/qa-bookings.test.ts |
| TC-BKG-009 | Booking belongs to the user in the token | Booking userId is the token owner; other user sees an empty list. | As expected. 1 test passed; 2 tests passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts, tests/bookings.test.ts |
| TC-BKG-010 | My bookings: newest first with event summary | Newest first; fields tickets, status, cancelledAt, totalPrice, event summary. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |

## Seat capacity & concurrency

| ID | Scenario | Expected | Actual | Status | Type | Evidence |
|---|---|---|---|---|---|---|
| TC-CON-001 | Available seats decrease after booking and increase after cancellation | 10 → 3 → 6; capacity stays 10. | As expected. 2 tests passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-CON-002 | Simultaneous bookings for the last seats (pessimistic) | Exactly "seats" bookings succeed; others "Not enough seats"; seats 0; no oversell. | As expected. 1 test passed. | **PASS** | Automated · Vitest + worker threads | tests/concurrency.test.ts |
| TC-CON-003 | Simultaneous bookings for the last seats (optimistic) | No oversell; ledger balanced. | As expected. 1 test passed. | **PASS** | Automated · Vitest + worker threads | tests/concurrency.test.ts |
| TC-CON-004 | 50 buyers compete for the final seat | Exactly one booking; 49 refusals. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + worker threads | tests/concurrency.test.ts |
| TC-CON-005 | Multi-ticket race: 4 buyers × 2 tickets for 5 seats | Exactly 2 succeed; 1 seat left; sold 4; capacity 5. | As expected. 2 tests passed. | **PASS** | Automated · Vitest + worker threads | tests/qa-concurrency.test.ts |
| TC-CON-006 | Two simultaneous cancellations of the same booking | One succeeds, one gets "already been cancelled"; seats restored once (5). | As expected. 2 tests passed. | **PASS** | Automated · Vitest + worker threads | tests/qa-concurrency.test.ts |
| TC-CON-007 | Interleaved bookings and cancellations keep the seat ledger balanced | seats_available + sold = capacity; sold ≤ 3; no negative seats. | As expected. 1 test passed. | **PASS** | Automated · Vitest + worker threads | tests/qa-concurrency.test.ts |
| TC-CON-008 | Burst of 20 simultaneous HTTP booking requests for 5 seats | Exactly 5 × 201 and 15 × 400; seats 0. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-concurrency.test.ts |
| TC-CON-009 | Optimistic booking loses the version it read → HTTP conflict | One success; one "updated at the same time" (409 message); seats 4. | As expected. 1 test passed. | **PASS** | Automated · Vitest + worker threads | tests/concurrency.test.ts |
| TC-CON-010 | SQLite lock contention: busy timeout returns 503 (service level) | "another booking is in progress"; no booking; seats unchanged. | As expected. 1 test passed. | **PASS** | Automated · Vitest + worker threads | tests/reliability.test.ts |
| TC-CON-011 | Lock contention over HTTP: 503 + Retry-After for book, cancel and add-seats; retry succeeds | Each blocked call: 503, Retry-After: 1, JSON error. Retry: 201; seat ledger correct. | As expected. 1 test passed. | **PASS** | Automated · Vitest + worker threads | tests/qa-concurrency.test.ts |
| TC-CON-012 | Transaction rolls back the seat change when the booking insert fails | Seats and version unchanged; no booking row. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/capacity.test.ts, tests/qa-integrity.test.ts |
| TC-CON-013 | Stability: concurrency suites repeated 5 times | Every run: 13/13 passed. | As expected. 5 of 5 runs reported "13 passed (13)". | **PASS** | Automated · evidence script | docs/evidence/concurrency-repeat.log |
| TC-CON-014 | Throughput / load benchmark | — | Not run: No load-testing tool is configured in the project and none was requested. No throughput or latency numbers are reported, to avoid unmeasured claims. | **NOT RUN** | Not run |  |

## Idempotency

| ID | Scenario | Expected | Actual | Status | Type | Evidence |
|---|---|---|---|---|---|---|
| TC-IDM-001 | Submit a booking with an Idempotency-Key, then repeat it | First 201; second 200 with the same booking id and total; 1 booking, seats 3, 1 key row. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/idempotency.test.ts |
| TC-IDM-002 | Reuse a key with different ticket count | 409 "different booking request"; still one booking; seats 4. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/idempotency.test.ts |
| TC-IDM-003 | Reuse a key for a different event | 409; nothing booked on B. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-IDM-004 | Same key text used by different users | Both 201 with different booking ids. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/idempotency.test.ts |
| TC-IDM-005 | Two simultaneous requests with the same key | Both succeed with the same booking id; one booking; seats 4. | As expected. 1 test passed. | **PASS** | Automated · Vitest + worker threads | tests/idempotency.test.ts |
| TC-IDM-006 | No key → each request creates its own booking | Two 201s with different ids. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/idempotency.test.ts |
| TC-IDM-007 | Key length validation | 400, 400, 201. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-IDM-008 | Replay and conflict with the optimistic lock | 201, 200 same id, 409; seats 3; one booking. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-IDM-009 | Replay after the event sold out | 200 with the original booking (not "Not enough seats"). | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-IDM-010 | Replay after the booking was cancelled | 200 with the cancelled booking; no new booking; seats 5. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-IDM-011 | A failed booking does not consume the key | No key stored after the failure; second request 201. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-IDM-012 | Ten sequential repeats create one booking | 201 then nine 200s; 1 booking; seats 9. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-IDM-013 | UI: double-clicking "Confirm booking" creates one booking | Exactly one new booking (checked through the API). | As expected. bookings before=1, after=2. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-IDM-014 | UI: "Retry same request" after a lost response replays the booking | UI says "This request was already booked"; exactly one new booking. | As expected. bookings before=2, after=3. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-IDM-015 | Idempotency key expiry (TTL) | — | Not applicable: Not implemented: keys are stored permanently in idempotency_keys. | **NOT APPLICABLE** | Not applicable |  |

## Cancellation

| ID | Scenario | Expected | Actual | Status | Type | Evidence |
|---|---|---|---|---|---|---|
| TC-CAN-001 | Cancel an existing booking (owner) | 200; status cancelled; seats back to 5. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts |
| TC-CAN-002 | Cancel an already cancelled booking | 409 "already been cancelled"; seats and status unchanged. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts, tests/qa-bookings.test.ts |
| TC-CAN-003 | Cancel another user's booking | 403 for both; booking stays confirmed; seats unchanged. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts, tests/qa-bookings.test.ts |
| TC-CAN-004 | Cancel a nonexistent booking | 404 "Booking not found". | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-CAN-005 | Seats restored exactly; status and cancelledAt set (both locks) | status cancelled, cancelledAt = clock time, seats 3 → 6, capacity 10. | As expected. 2 tests passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-CAN-006 | Cancellation after the event has started | 400 "only be cancelled before the event starts"; seats not returned. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/bookings.test.ts |
| TC-CAN-007 | Released seats can be sold again, up to capacity only | 201 then 400; sold 2; seats 0; capacity 2. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-bookings.test.ts |
| TC-CAN-008 | Refunds | — | Not applicable: There is no payment integration, so there is nothing to refund. | **NOT APPLICABLE** | Not applicable |  |

## Database integrity

| ID | Scenario | Expected | Actual | Status | Type | Evidence |
|---|---|---|---|---|---|---|
| TC-DB-001 | Foreign key constraints | Every insert rejected (FOREIGN KEY, or CHECK for the unknown status). | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-integrity.test.ts |
| TC-DB-002 | Referential integrity on delete | Both rejected with FOREIGN KEY. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-integrity.test.ts |
| TC-DB-003 | Unique constraints | Each rejected with UNIQUE. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-integrity.test.ts, tests/schema.test.ts |
| TC-DB-004 | CHECK constraints | Each rejected with CHECK. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-integrity.test.ts, tests/schema.test.ts |
| TC-DB-005 | Capacity trigger | Extra confirmed row rejected ("exceed seat capacity"); cancelled row allowed. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-integrity.test.ts, tests/capacity.test.ts |
| TC-DB-006 | Normalised schema and reference data | roles, users, categories, events, booking_statuses, bookings exist; events has category_id, version, seat_capacity. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/schema.test.ts |
| TC-DB-007 | Migration is idempotent | No errors; 2 roles, 4 categories, 2 statuses, 1 trigger, data intact. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-integrity.test.ts |
| TC-DB-008 | Migration of existing (legacy) databases | seat_capacity rebuilt from free seats + confirmed tickets only; idempotency table created; admin role added. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/capacity.test.ts, tests/qa-integrity.test.ts |
| TC-DB-009 | No invalid records after mixed API traffic | No total mismatches, negative seats, orphan or duplicate keys, ledger mismatches; foreign_key_check empty; integrity_check ok. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-integrity.test.ts |
| TC-DB-010 | Connection settings: foreign keys, WAL, synchronous FULL | foreign_keys 1, journal_mode wal, synchronous 2. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-integrity.test.ts, tests/reliability.test.ts |
| TC-DB-011 | Database left consistent by the real browser session | All checks clean. | As expected. integrity_check=ok, foreign_key_violations=0, total_price_mismatches=0, negative_or_over_capacity_events=0, ledger_mismatches=0, orphan_idempotency_keys=0, keys_pointing_to_same_booking=0. | **PASS** | Automated · evidence script | docs/evidence/e2e-db-integrity.json |

## Frontend (browser)

| ID | Scenario | Expected | Actual | Status | Type | Evidence |
|---|---|---|---|---|---|---|
| TC-FE-001 | Landing page for an anonymous visitor | Hero heading, Log in and Create an account links. | As expected. screenshots/fe01-landing-desktop.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-002 | Protected pages redirect to login | Each redirects to /login. | As expected. All three routes redirected to /login. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-003 | Custom 404 page | "This page is not on the ticket desk" with a 404 label. | As expected. screenshots/fe03-not-found.png (HTTP 200). | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-004 | Registration form: empty-field validation | Three inline errors; aria-invalid set; no API call. | As expected. screenshots/fe04-register-validation.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-005 | Registration form: invalid email and short password | "Enter a valid email" and "at least 8 characters". | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-006 | Password show/hide toggle | Input type switches password → text → password. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-007 | Successful registration signs in | Lands on Events; name in header; JWT stored. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-008 | Log out | Landing page; token removed from localStorage. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-009 | Duplicate registration shows the server error | "An account with this email already exists". | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-010 | Login with a wrong password | "Invalid email or password". | As expected. screenshots/fe10-login-error.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-011 | Login returns the user to the page they requested (DEF-08) | Lands on /bookings. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-012 | My bookings empty state | "No bookings yet" message is shown. | As expected. screenshots/fe12-bookings-empty.png (table header cells rendered under the empty state: 7). | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-013 | Events listing | All upcoming seeded events; started event hidden. | As expected. screenshots/fe13-events-desktop.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-014 | Search by name | After the debounce, only that event is listed. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-015 | Category filter | Only Theatre cards. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-016 | Availability filter and sold-out state | Only the sold-out event, with a disabled "Sold out" button. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-017 | Sort by date | Card order reversed. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-018 | Events empty state | "No events match". | As expected. screenshots/fe18-events-empty.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-019 | Event details page | URL /events/<code>; venue, price 19.99, seats 5. | As expected. screenshots/fe19-event-details.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-020 | Event details for an unknown code | "Event not found". | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-021 | Started event cannot be booked from its page | Disabled "Already started" button. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-022 | Booking dialog: total and ticket validation | Total 59.97; "Only 5 seats are left"; "at least 1". | As expected. screenshots/fe22-booking-dialog-validation.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-023 | Booking confirmation | "Booked 2 tickets for …"; seats on the page 5 → 3. | As expected. screenshots/fe23-booking-confirmed.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-024 | My bookings list | Row with event, total 39.98, status confirmed. | As expected. screenshots/fe26-my-bookings.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-025 | Cancellation from My bookings | Notice shown; row shows cancelled without a Cancel button; API seats back to 4. | As expected. screenshots/fe27-booking-cancelled.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-026 | Normal user opening /admin | "Admins only"; no Admin nav link. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-027 | Invalid stored token logs the user out | API 401 → session cleared → /login. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-028 | Loading state | Skeleton cards while loading, then the list. | As expected. screenshots/fe30-loading-skeleton.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-029 | Error state (API 500) | Error alert with the server message. | As expected. screenshots/fe31-error-state.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-030 | Error state (network failure) | "Network error. Check your connection and try again." | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-031 | Admin dashboard | Manage events table, including started events. | As expected. screenshots/fe33-admin-dashboard.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-032 | Admin form validation | Inline messages; no POST /api/events. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-033 | Admin creates an event | Success notice; row in table; API shows price 49.5, 25 seats, conference. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-034 | Admin duplicate event code | 409 message shown. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-035 | Admin updates an event | "Event updated."; API shows price 55, version 2. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-036 | Admin adds seats | "… now has 30 seats available." | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-037 | Admin deletes an event without bookings | Notice; row removed. | As expected. All browser assertions held. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-038 | Admin delete refused for an event with bookings | "Cannot delete an event that has bookings" inside the dialog. | As expected. screenshots/fe40-admin-delete-refused.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-039 | Responsive layout at 390 px (mobile) | No page-level horizontal overflow. | As expected. screenshots/fe-mobile-landing.png, screenshots/fe-mobile-events.png, screenshots/fe-mobile-bookings.png, screenshots/fe-mobile-admin.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-040 | Responsive layout at 820 px (tablet) | No page-level horizontal overflow. | As expected. screenshots/fe-tablet-landing.png, screenshots/fe-tablet-events.png, screenshots/fe-tablet-bookings.png, screenshots/fe-tablet-admin.png. | **PASS** | Automated · Playwright (Chromium) | tests/e2e/frontend.e2e.mjs |
| TC-FE-041 | Visual review: My bookings empty state has no stray table (DEF-09) | Only the "No bookings yet" card is shown. | An empty table header row (Booking, Event, Booked, Tickets, Total, Status) is rendered below the empty-state card. FE-12 also counted 7 header cells. | **FAIL** | Manual · screenshot review | docs/evidence/screenshots/fe12-bookings-empty.png, docs/evidence/screenshots/fe-mobile-bookings.png |
| TC-FE-042 | Visual review: mobile and tablet layout | Readable layout, no clipped text, controls stacked sensibly. | Layouts are readable and stack correctly. Observation OBS-02: on 390 px the admin table actions sit in a horizontal scroll area and are off-screen until scrolled. | **PASS** | Manual · screenshot review | docs/evidence/screenshots/fe-mobile-landing.png, docs/evidence/screenshots/fe-mobile-events.png, docs/evidence/screenshots/fe-mobile-admin.png, docs/evidence/screenshots/fe-tablet-admin.png |
| TC-FE-043 | Visual review: booking dialog, confirmation, cancellation, loading and error screens | Messages visible and consistent with the action. | All states render as expected. Observations OBS-03 (duplicate error and stale success notice on refused delete) and OBS-04 (dialog date format differs from the page). | **PASS** | Manual · screenshot review | docs/evidence/screenshots/fe22-booking-dialog-validation.png, docs/evidence/screenshots/fe27-booking-cancelled.png, docs/evidence/screenshots/fe31-error-state.png, docs/evidence/screenshots/fe40-admin-delete-refused.png |
| TC-FE-044 | No JavaScript runtime errors in the browser console | Only network errors deliberately triggered by tests; no JavaScript exceptions. | As expected. 8 console errors, all "Failed to load resource" for responses the tests triggered on purpose (401/409/500/503/aborted); 0 other errors. | **PASS** | Automated · Playwright (Chromium) | docs/evidence/e2e-results.json |
| TC-FE-045 | Cross-browser (Firefox, WebKit/Safari) | — | Not run: Only Chromium is installed in this environment. | **NOT RUN** | Not run |  |
| TC-FE-046 | Accessibility audit (screen reader, axe, keyboard-only) | — | Not run: No accessibility tooling is configured. Source review only noted that dialogs do not close on Escape (OBS-08); this was not executed. | **NOT RUN** | Not run |  |
| TC-FE-047 | Frontend unit/component tests | — | Not applicable: The frontend has no test runner (package.json has build and lint only). Adding one would add dependencies, so browser tests were used instead. | **NOT APPLICABLE** | Not applicable |  |
| TC-FE-048 | Physical mobile devices | — | Not run: No devices available; responsive behaviour was checked with emulated viewports (TC-FE-039/040). | **NOT RUN** | Not run |  |

## API & security

| ID | Scenario | Expected | Actual | Status | Type | Evidence |
|---|---|---|---|---|---|---|
| TC-SEC-001 | Consistent error shape across 400/401/403/404/409 | Each is JSON with exactly one key, "error" (string). | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-002 | Invalid JSON body | 400 {"error":"Request body must be valid JSON"}. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-003 | Body that is not a JSON object | 400 with an error string. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-004 | Oversized JSON body (> 100 kB) (DEF-01) | 413 with a JSON error. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-005 | Unsupported request charset (DEF-02) | 415 with a JSON error. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-006 | Security headers on success and error responses | nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy; no X-Powered-By. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts, tests/auth.test.ts |
| TC-SEC-007 | CORS configuration | No Access-Control-Allow-Origin header (same-origin only; the dev and preview servers proxy /api). | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-008 | Sensitive information exposure: password hashes and JWT claims | No "password" or bcrypt hash in bodies; JWT claims are only sub, email, role, iat, exp. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-009 | Internal errors do not leak details | Response body contains no SQLite messages or stack frames. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-010 | Valid token for a user that no longer exists (DEF-03) | 401. | 500 "Internal server error" (FOREIGN KEY failure on the booking insert). GET /api/bookings/me returns 200 with an empty list. | **FAIL** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-011 | Unknown API route (DEF-07) | 404 with a JSON body. | 404 with Express's default HTML page (text/html). | **FAIL** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-012 | Route id and lock-mode validation | 400 with a specific message for each. | As expected. 1 test passed; 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-013 | SQL injection payloads in search and login | Search 200 with no results; login 400; tables and rows intact. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-014 | Health check is public | 200 {"status":"ok"}. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-015 | Environment variables: defaults and PORT validation | Documented defaults; invalid PORT throws; explicit values used. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-016 | SQLITE_BUSY_TIMEOUT_MS handling | PRAGMA busy_timeout 1234, then the 8000 fallback. | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-017 | Production refuses the default JWT secret | Non-zero exit with "JWT_SECRET must be changed". | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-018 | Admin seeding refuses a short ADMIN_PASSWORD | Non-zero exit with "ADMIN_PASSWORD must be at least 8 characters". | As expected. 1 test passed. | **PASS** | Automated · Vitest + Supertest | tests/qa-api-security.test.ts |
| TC-SEC-019 | Dependency vulnerabilities | 0 vulnerabilities. | As expected. 2 of 2 packages report "found 0 vulnerabilities". | **PASS** | Automated · evidence script | docs/evidence/npm-audit.log |
| TC-SEC-020 | No secrets or databases committed; no production source maps | No matches; sourcemap false; no .map files. | As expected. 2 of 2 searches returned no matches; sourcemap false; 0 .map files in dist. | **PASS** | Automated · evidence script | docs/evidence/secret-scan.log |
| TC-SEC-021 | Login rate limiting / brute-force protection | — | Not applicable: Not implemented (no rate-limit middleware). Recorded as observation OBS-05. | **NOT APPLICABLE** | Not applicable |  |
| TC-SEC-022 | HTTPS, HSTS and Content-Security-Policy | — | Not applicable: Not configured by the application; these belong to the deployment (reverse proxy / hosting), which is outside this repository. | **NOT APPLICABLE** | Not applicable |  |

## Defects

| ID | Severity | Status | Title | Tests |
|---|---|---|---|---|
| DEF-01 | Medium | Fixed | Request body over 100 kB returned 500 instead of 413 | TC-SEC-004 (API-03) |
| DEF-02 | Low | Fixed | Unsupported charset in Content-Type returned 500 instead of 415 | TC-SEC-005 (API-04) |
| DEF-03 | Low | Open | A valid token for a user that no longer exists causes a 500 on booking | TC-SEC-010 (API-11, expected failure) |
| DEF-04 | Medium | Fixed | Passwords were limited by characters, but bcrypt reads only 72 bytes | TC-AUTH-006 (AUTH-04) |
| DEF-05 | Low | Open | Event dates are parsed leniently ("1" becomes 2001-01-01) | TC-EVT-024 (EVT-04, expected failure) |
| DEF-06 | Low | Open | No upper bound on seat capacity (1e300 accepted) | TC-EVT-022 (EVT-09, expected failure) |
| DEF-07 | Low | Open | Unknown /api routes return Express's HTML 404 page | TC-SEC-011 (API-12, expected failure) |
| DEF-08 | Medium | Fixed | After login the user was sent to / instead of the protected page they asked for | TC-FE-011 (FE-11) |
| DEF-09 | Cosmetic | Open | My bookings shows an empty table header under the "No bookings yet" message | TC-FE-041 (manual) |
