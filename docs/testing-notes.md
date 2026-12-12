# Testing notes

These notes go with the QA audit on branch `testing-and-test-report`. The branch was created from the submitted commit `8131c56`.

| File | What it is |
|---|---|
| `docs/test-report.html` | The dashboard. Open it in any browser; it works offline. |
| `docs/test-results.json` | The source of truth. The HTML embeds this data. |
| `docs/test-cases.md` | Every test case as a Markdown table, built from the JSON. |
| `docs/evidence/` | Raw logs, JSON reports and screenshots from the real runs. |
| `docs/scripts/` | The test catalog and the report generator. |

## How the results are produced

1. The tests run and write raw evidence: the Vitest JSON report, the Playwright results file and the logs.
2. `docs/scripts/test-catalog.mjs` lists every test case. Each case either points to its evidence (a Vitest test, a browser check or an evidence rule) or carries an explicit `NOT_RUN` or `NOT_APPLICABLE` status with a reason.
3. `node docs/scripts/build-report.mjs` matches each case to its evidence and writes `test-results.json`, `test-cases.md` and `test-report.html`.
   - The build stops if a case points at a test or file that does not exist.
   - Automated statuses are never typed by hand.

Pass rate is passed ÷ (passed + failed). Not-run, blocked and not-applicable cases are excluded.

### How the counts relate

Four different numbers appear in this audit. They count different things and are not meant to add up to each other.

| Count | What it counts |
|---|---|
| **125** | Vitest test executions. An `it.each` test counts once per variant, and the 4 `it.fails()` tests for open defects are included. |
| **42** | Playwright browser checks (FE-01 to FE-42). |
| **174** | Unique catalog cases. A case is a requirement-level scenario such as "a user cannot cancel another user's booking", not a single test. |
| **161** | Executed catalog cases (passed + failed). The other 13 are 4 not run and 9 not applicable. |

How automated checks map onto cases:

- **Vitest → cases is many-to-many.** The 125 tests back 111 cases. 15 tests count toward more than one case (at most 3), and 26 cases cite more than one test (21 of them pair an original test with a QA test for the same rule).
  - A case passes only when every test it cites passes.
  - A case backed by an `it.fails()` test is reported as FAIL while the defect still reproduces.
- **Browser checks → cases is one-to-one.** 42 checks back 42 cases. No check is counted twice.
- **5 cases** are decided from evidence files: the 5 repeated concurrency runs, `npm audit`, the secret scan, the database integrity check after the browser run, and the browser console log.
- **3 cases** come from manual screenshot review.

111 + 42 + 5 + 3 = 161 executed cases. The build script stops with an error if any Vitest test or browser check is not linked to a case, or if these sources do not add up. The same figures are in `test-results.json` under `countMethodology` and in the report's execution notes.

### Rebuild after a new run

Run the backend suite, writing the Vitest JSON report:

```bash
npx vitest run --reporter=default --reporter=json --outputFile.json=docs/evidence/vitest-results.json
```

Then rebuild the report:

```bash
node docs/scripts/build-report.mjs
```

If you use the JSON reporter, remove absolute paths from the output before committing it. The committed evidence was stripped of the machine's checkout path.

## Conventions

- **Known open defects use `it.fails()`.** The test asserts the *correct* behaviour, so it fails while the defect exists.
  - Vitest prints these as "expected fail", and its JSON lists them as passed.
  - The report generator confirms each `[DEF-nn]` test is declared with `it.fails(` and reports the case as **FAIL**.
  - When a defect is fixed, the `it.fails()` test turns red. Change it to `it()`.
- **Test IDs.**
  - Vitest titles begin with a short ID such as `AUTH-04` or `CONC-05`.
  - Browser checks use `FE-nn`.
  - Report cases use `TC-<AREA>-nnn` and reference the tests that prove them.
- **Isolation.**
  - Every backend test creates a fresh SQLite file in the OS temp folder through `tests/helpers.ts`.
  - The browser run used a throwaway database outside the repository, which was deleted afterwards.
  - The project's `data/` folder was never created or touched.

## Red → Green

| Defect | Red (submitted code) | Fix | Green |
|---|---|---|---|
| DEF-01 / DEF-02 | API-03/04 got 500 for an oversized body or an unknown charset | `src/http.ts` maps body-parser 4xx errors (413, 415) to JSON responses | `evidence/red-green/DEF-01-02-*.log` |
| DEF-04 | AUTH-04: a 44-character password of 80 UTF-8 bytes (36 × `é` + 8 letters) was accepted, though bcrypt ignores everything after byte 72 | `src/modules/auth/auth.routes.ts` also limits the password to 72 UTF-8 bytes | `evidence/red-green/DEF-04-*.log` |
| DEF-08 | FE-11: `/bookings → /login → /bookings → /` | `frontend/src/pages/AuthPages.tsx`: the logged-in redirect uses `from` instead of `/` | `evidence/red-green/DEF-08-*` |

Most new tests describe behaviour that already worked, so they passed on their first run. To show they can still catch regressions, four mutations were applied to the application code one at a time, then reverted with `git checkout`. Each one was caught:

| Mutation | Caught by |
|---|---|
| `requireAdmin` disabled | AUTH-12 |
| Cancelling restores one seat too many | CAN-03 |
| Idempotency fingerprint check removed | IDEM-02 and IDEM-03 |
| LIKE wildcard escaping removed | EVT-13 |

Details are in `evidence/mutation-check.log`.

## Concurrency

- `tests/qa-concurrency.test.ts` uses worker threads, each with its own SQLite connection, so races are real and not serialised by one connection.
- A shared `Int32Array` barrier releases the workers together.
- CONC-05 holds a write lock in a separate worker and checks three things:
  - booking, cancelling and adding seats each return **503 with `Retry-After: 1`** while the lock is held;
  - the request succeeds once the lock is released;
  - no seats were lost.
- The concurrency files were run 5 times in a row: 13/13 passed each time (`evidence/concurrency-repeat.log`).
- **Scope limit:** the HTTP burst tests (CONC-04) run inside one Node process, where requests reach SQLite one after another. Cross-process contention is covered by the worker tests, not by the HTTP tests. No load or throughput benchmark was run (TC-CON-014 is NOT RUN).

## Browser end-to-end run

`tests/e2e/frontend.e2e.mjs` is a Playwright script. It is not part of `npm test`.

**1. Start the API on a throwaway database.** Use a temporary database path and test-only credentials:

```bash
PORT=3001 JWT_SECRET=e2e-only-secret DATABASE_PATH=/tmp/e2e.sqlite ADMIN_EMAIL=admin@e2e.test ADMIN_PASSWORD=AdminPass123 npm start
```

**2. Build and serve the frontend:**

```bash
cd frontend && npm run build && API_PORT=3001 npx vite preview --port 4173
```

**3. Run the checks:**

```bash
BASE_URL=http://127.0.0.1:4173 ADMIN_EMAIL=admin@e2e.test ADMIN_PASSWORD=AdminPass123 OUT_DIR=/tmp/e2e-out node tests/e2e/frontend.e2e.mjs
```

Results:

- 42/42 checks passed in Chromium at desktop (1366×900), tablet (820×1180) and mobile (390×844) sizes.
- The browser logged 8 console errors. All were "Failed to load resource" for 401, 409, 500 and 503 responses and an aborted request, which the tests triggered on purpose. There were no JavaScript exceptions.
- After the run, `PRAGMA integrity_check` returned ok and no seat counts were violated (`evidence/e2e-db-integrity.json`).

- The final browser run was made after the review fix to FE-41/FE-42 (below). All 24 screenshots in `evidence/screenshots/` come from that one run (run tag `MXK77PRO`, visible in the seeded event names).

## Final review (before the README update)

- Reverted the DEF-01/02 and DEF-04 fixes temporarily: API-03, API-04 and AUTH-04 failed. Restored them: all passed.
- Probed each open defect directly. The responses match the report, with one addition: DEF-05 depends on the server time zone (`00:00Z` under UTC, `05:00Z` under America/New_York).
- An independent script cross-checked all 174 statuses against the raw Vitest and Playwright results. No mismatches. All 125 Vitest tests and all 42 browser checks are linked to at least one case. The original `capacity.test.ts` test was not linked before; it now backs TC-EVT-027.
- **FE-41/FE-42 fix.** The checks said they measured horizontal overflow "on landing, events, bookings, admin". The landing page was only screenshotted, and the tablet landing screenshot had caught the "Loading page…" fallback. The check now waits for the page heading and measures the landing page too. The full browser suite was rerun: 42/42 passed.
- The root `.gitignore` ignores `*.log`. `docs/evidence/.gitignore` re-includes the evidence logs so they are not lost on commit.
- The HTML embeds exactly the contents of `docs/test-results.json`, loads no external resources, and contains no hardcoded result numbers.

## Manual cases

The three manual cases (TC-FE-041, 042 and 043) are reviews of the screenshots in `evidence/screenshots/`. The QA agent did these reviews. They were **not** carried out by a human tester or on physical devices. These cases are NOT RUN with reasons:

- Cross-browser runs in Firefox and WebKit.
- A full accessibility audit with assistive technology.
- Testing on real phones.

## Defects

**Fixed:**

| ID | Severity | Defect |
|---|---|---|
| DEF-01 | Medium | Body over 100 kB returned 500 instead of 413 |
| DEF-02 | Low | Unsupported charset returned 500 instead of 415 |
| DEF-04 | Medium | Password length was limited in characters, but bcrypt only reads 72 bytes |
| DEF-08 | Medium | After login the user went to `/` instead of the protected page they asked for |

**Open**, left unchanged so application behaviour is preserved. Each has a recommendation in the report.

| ID | Severity | Defect |
|---|---|---|
| DEF-03 | Low | A valid token for a deleted user gets 500 on booking (should be 401) |
| DEF-05 | Low | Event dates are parsed leniently: `"1"` becomes 1 January 2001 at midnight in the *server's* time zone, so the stored instant depends on where the server runs |
| DEF-06 | Low | No upper bound on seat capacity (`1e300` accepted) |
| DEF-07 | Low | Unknown `/api` routes return Express's HTML 404 instead of JSON |
| DEF-09 | Cosmetic | An empty table header appears under "No bookings yet" |

## Observations (not counted as defects)

- **OBS-01:** past-dated events can be created.
- **OBS-02:** on mobile, the admin actions are off-screen inside a horizontal scroll.
- **OBS-03:** a refused delete shows a duplicate error and leaves the old success notice visible.
- **OBS-04:** the booking dialog uses a different date format from the rest of the app.
- **OBS-05:** there is no login rate limiting.
- **OBS-06:** the JWT is stored in localStorage and cannot be revoked.
- **OBS-07:** the `.env.example` port comment is wrong.
- **OBS-08:** dialogs have no Escape handler and no focus trap.
- **OBS-09:** the footer shows Log in and Register to signed-in users.
- **OBS-10:** the README said "35 tests passed". It was left alone during the audit and updated after approval with the verified figures.
- **OBS-11:** 8 lint warnings, all present in the baseline.

Full text is in the report.

## Environment

Node v22.23.5 on Linux, SQLite via `node:sqlite`, Vitest with Supertest, and Chromium driven by Playwright. Exact package versions are in `test-results.json` under `environment`.
