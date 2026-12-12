// Browser end-to-end checks for the React frontend, driven by Playwright.
//
// Not part of `npm test`. It needs a running API and a served frontend:
//   1. API:      PORT=3001 JWT_SECRET=... DATABASE_PATH=<temp file> ADMIN_EMAIL=... ADMIN_PASSWORD=... npm start
//   2. Frontend: (cd frontend && npm run build && API_PORT=3001 npx vite preview --port 4173)
//   3. Run:      BASE_URL=http://127.0.0.1:4173 ADMIN_EMAIL=... ADMIN_PASSWORD=... OUT_DIR=<dir> node tests/e2e/frontend.e2e.mjs
//
// Use a throwaway DATABASE_PATH: the script creates users, events, and bookings.
// Results are written to OUT_DIR/e2e-results.json and screenshots to OUT_DIR/screenshots.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:4173';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const OUT_DIR = path.resolve(process.env.OUT_DIR ?? 'e2e-output');
const SHOTS = path.join(OUT_DIR, 'screenshots');
if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD are required');
fs.mkdirSync(SHOTS, { recursive: true });

const run = Date.now().toString(36).toUpperCase();
const results = [];
const consoleErrors = [];

async function check(id, title, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ id, title, status: 'PASS', detail: detail ?? '', durationMs: Date.now() - started });
    console.log(`PASS ${id} ${title}`);
  } catch (error) {
    results.push({ id, title, status: 'FAIL', detail: String(error?.message ?? error).split('\n')[0], durationMs: Date.now() - started });
    console.log(`FAIL ${id} ${title}: ${error?.message ?? error}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function api(method, url, token, body) {
  const response = await fetch(`${BASE_URL}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  return `screenshots/${name}.png`;
}

// ---------- Seed data through the public API ----------
const adminLogin = await api('POST', '/api/auth/login', undefined, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
if (adminLogin.status !== 200) throw new Error(`Admin login failed: ${adminLogin.status}`);
const adminToken = adminLogin.body.token;
const year = new Date().getUTCFullYear() + 1;
const codes = { jazz: `JAZZ-${run}`, cup: `CUP-${run}`, sold: `SOLD-${run}`, play: `PLAY-${run}`, past: `PAST-${run}` };
const seed = [
  { eventCode: codes.jazz, name: `Jazz Night ${run}`, venue: 'Town Hall', category: 'concert', startsAt: `${year}-03-01T18:00:00.000Z`, ticketPrice: 19.99, seatsAvailable: 5 },
  { eventCode: codes.cup, name: `City Cup ${run}`, venue: 'Stadium', category: 'sports', startsAt: `${year}-05-01T15:00:00.000Z`, ticketPrice: 80, seatsAvailable: 50 },
  { eventCode: codes.sold, name: `Sold Out Gala ${run}`, venue: 'Opera House', category: 'theatre', startsAt: `${year}-04-01T19:00:00.000Z`, ticketPrice: 120, seatsAvailable: 0 },
  { eventCode: codes.play, name: `Delete Me Play ${run}`, venue: 'Studio', category: 'theatre', startsAt: `${year}-06-01T19:00:00.000Z`, ticketPrice: 10, seatsAvailable: 5 },
  { eventCode: codes.past, name: `Yesterday Talk ${run}`, venue: 'Hall B', category: 'conference', startsAt: '2020-01-01T09:00:00.000Z', ticketPrice: 5, seatsAvailable: 5 },
];
const events = {};
for (const event of seed) {
  const created = await api('POST', '/api/events', adminToken, event);
  if (created.status !== 201) throw new Error(`Seed event failed: ${created.status} ${JSON.stringify(created.body)}`);
  events[event.eventCode] = created.body.event;
}

const browser = await chromium.launch();
const user = { name: `QA User ${run}`, email: `qa.${run.toLowerCase()}@example.com`, password: 'QaPassword1' };

async function newPage(viewport = { width: 1366, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(`${page.url()} :: ${message.text()}`);
  });
  return { ctx, page };
}

async function loginAs(page, email, password) {
  await page.goto(`${BASE_URL}/login`);
  await page.fill('#login-email', email);
  await page.fill('#login-password', password);
  await page.click('button[type=submit]');
  await page.waitForURL(`${BASE_URL}/`);
}

// ---------- Anonymous visitor ----------
{
  const { ctx, page } = await newPage();
  await check('FE-01', 'Landing page offers log in and registration to an anonymous visitor', async () => {
    await page.goto(BASE_URL);
    await page.getByRole('heading', { name: 'Book tickets for live events' }).waitFor();
    assert(await page.getByRole('link', { name: 'Create an account' }).isVisible(), 'Create an account link missing');
    return shot(page, 'fe01-landing-desktop');
  });
  await check('FE-02', 'Protected pages redirect an anonymous visitor to /login', async () => {
    for (const route of ['/bookings', '/admin', `/events/${codes.jazz.toLowerCase()}`]) {
      await page.goto(`${BASE_URL}${route}`);
      await page.waitForURL(`${BASE_URL}/login`);
    }
    return 'All three routes redirected to /login';
  });
  await check('FE-03', 'Custom 404 page renders for an unknown address', async () => {
    const response = await page.goto(`${BASE_URL}/this/page/does-not-exist`);
    await page.getByRole('heading', { name: 'This page is not on the ticket desk' }).waitFor();
    assert(await page.getByText('404', { exact: true }).isVisible(), '404 label missing');
    return `${await shot(page, 'fe03-not-found')} (HTTP ${response?.status()})`;
  });
  await ctx.close();
}

// ---------- Registration and login ----------
{
  const { ctx, page } = await newPage();
  await check('FE-04', 'Registration form shows inline errors for empty fields without calling the API', async () => {
    let apiCalls = 0;
    page.on('request', (request) => { if (request.url().includes('/api/auth/register')) apiCalls += 1; });
    await page.goto(`${BASE_URL}/register`);
    await page.click('button[type=submit]');
    for (const text of ['Name is required', 'Email is required', 'Password must be at least 8 characters']) {
      await page.getByText(text).waitFor();
    }
    assert(apiCalls === 0, `register API called ${apiCalls} times`);
    assert(await page.getAttribute('#register-email', 'aria-invalid') === 'true', 'aria-invalid not set on email');
    return shot(page, 'fe04-register-validation');
  });
  await check('FE-05', 'Registration form rejects a malformed email and a short password', async () => {
    await page.fill('#register-name', user.name);
    await page.fill('#register-email', 'not-an-email');
    await page.fill('#register-password', 'short');
    await page.click('button[type=submit]');
    await page.getByText('Enter a valid email').waitFor();
    await page.getByText('Password must be at least 8 characters').waitFor();
  });
  await check('FE-06', 'Password visibility toggle switches the input type', async () => {
    assert(await page.getAttribute('#register-password', 'type') === 'password', 'not masked initially');
    await page.getByRole('button', { name: 'Show password' }).click();
    assert(await page.getAttribute('#register-password', 'type') === 'text', 'not revealed');
    await page.getByRole('button', { name: 'Hide password' }).click();
    assert(await page.getAttribute('#register-password', 'type') === 'password', 'not masked again');
  });
  await check('FE-07', 'Successful registration signs the user in and lands on the events list', async () => {
    await page.fill('#register-email', user.email);
    await page.fill('#register-password', user.password);
    await page.click('button[type=submit]');
    await page.waitForURL(`${BASE_URL}/`);
    await page.getByRole('heading', { name: 'Events', exact: true }).waitFor();
    assert(await page.getByText(user.name).isVisible(), 'user name missing from header');
    const stored = await page.evaluate(() => localStorage.getItem('frontrow.token'));
    assert(stored && stored.split('.').length === 3, 'token not stored');
  });
  await check('FE-08', 'Log out clears the session and returns to the landing page', async () => {
    await page.getByRole('button', { name: 'Log out' }).click();
    await page.getByRole('heading', { name: 'Book tickets for live events' }).waitFor();
    const stored = await page.evaluate(() => localStorage.getItem('frontrow.token'));
    assert(stored === null, 'token still stored');
  });
  await check('FE-09', 'Registering an existing email shows the server error message', async () => {
    await page.goto(`${BASE_URL}/register`);
    await page.fill('#register-name', 'Someone Else');
    await page.fill('#register-email', user.email.toUpperCase());
    await page.fill('#register-password', 'AnotherPass1');
    await page.click('button[type=submit]');
    await page.getByText('An account with this email already exists').waitFor();
  });
  await check('FE-10', 'Login with a wrong password shows "Invalid email or password"', async () => {
    await page.goto(`${BASE_URL}/login`);
    await page.fill('#login-email', user.email);
    await page.fill('#login-password', 'WrongPassword9');
    await page.click('button[type=submit]');
    await page.getByText('Invalid email or password').waitFor();
    return shot(page, 'fe10-login-error');
  });
  await check('FE-11', 'Login returns the user to the protected page they asked for', async () => {
    await page.goto(`${BASE_URL}/bookings`);
    await page.waitForURL(`${BASE_URL}/login`);
    await page.fill('#login-email', user.email);
    await page.fill('#login-password', user.password);
    await page.click('button[type=submit]');
    await page.waitForURL(`${BASE_URL}/bookings`);
    await page.getByRole('heading', { name: 'My bookings' }).waitFor();
  });
  await check('FE-12', 'My bookings shows an empty state when the user has no bookings', async () => {
    await page.getByRole('heading', { name: 'No bookings yet' }).waitFor();
    const headerCells = await page.locator('table thead th').count();
    return `${await shot(page, 'fe12-bookings-empty')} (table header cells rendered under the empty state: ${headerCells})`;
  });
  await ctx.close();
}

// ---------- Events list, search, filters, details, booking ----------
{
  const { ctx, page } = await newPage();
  await loginAs(page, user.email, user.password);

  const cardTitles = () => page.locator('article h2').allTextContents();

  await check('FE-13', 'Events list shows upcoming seeded events and hides started ones', async () => {
    await page.getByRole('link', { name: events[codes.jazz].name }).waitFor();
    const titles = await cardTitles();
    for (const code of [codes.jazz, codes.cup, codes.sold, codes.play]) assert(titles.includes(events[code].name), `${code} missing`);
    assert(!titles.includes(events[codes.past].name), 'started event is listed');
    return shot(page, 'fe13-events-desktop');
  });
  await check('FE-14', 'Search by name filters the list (debounced)', async () => {
    await page.fill('input[placeholder="Event name"]', `City Cup ${run}`);
    await page.waitForFunction((name) => {
      const titles = [...document.querySelectorAll('article h2')].map((node) => node.textContent);
      return titles.length === 1 && titles[0] === name;
    }, events[codes.cup].name, { timeout: 5000 });
    await page.fill('input[placeholder="Event name"]', '');
  });
  await check('FE-15', 'Category filter shows only that category', async () => {
    await page.getByLabel('Category').selectOption('theatre');
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('article p.uppercase')].map((node) => node.textContent);
      return labels.length > 0 && labels.every((label) => label === 'Theatre');
    }, undefined, { timeout: 5000 });
    const titles = await cardTitles();
    assert(titles.includes(events[codes.sold].name) && !titles.includes(events[codes.jazz].name), `unexpected titles ${titles}`);
    await page.getByLabel('Category').selectOption('');
    await page.getByRole('link', { name: events[codes.jazz].name }).waitFor();
  });
  await check('FE-16', 'Availability filter "Sold out" shows the sold-out event with a disabled button', async () => {
    await page.getByLabel('Availability').selectOption('sold-out');
    const titles = await cardTitles();
    assert(titles.includes(events[codes.sold].name), 'sold-out event missing');
    assert(!titles.includes(events[codes.jazz].name), 'available event shown under Sold out');
    const button = page.locator('article', { hasText: events[codes.sold].name }).getByRole('button');
    assert((await button.textContent()) === 'Sold out' && await button.isDisabled(), 'Sold out button not disabled');
    await page.getByLabel('Availability').selectOption('all');
  });
  await check('FE-17', 'Sort "Latest first" reverses the date order', async () => {
    const soonest = await cardTitles();
    await page.getByLabel('Sort by date').selectOption('latest');
    const latest = await cardTitles();
    assert(JSON.stringify(latest) === JSON.stringify([...soonest].reverse()), `order not reversed: ${latest}`);
    await page.getByLabel('Sort by date').selectOption('soonest');
  });
  await check('FE-18', 'A search with no matches shows the empty state', async () => {
    await page.fill('input[placeholder="Event name"]', 'zz-no-such-event-zz');
    await page.getByRole('heading', { name: 'No events match' }).waitFor({ timeout: 5000 });
    const shotPath = await shot(page, 'fe18-events-empty');
    await page.fill('input[placeholder="Event name"]', '');
    await page.getByRole('link', { name: events[codes.jazz].name }).waitFor();
    return shotPath;
  });
  await check('FE-19', 'Event details page shows venue, price, and seats for the event code in the URL', async () => {
    await page.getByRole('link', { name: events[codes.jazz].name }).click();
    await page.waitForURL(`${BASE_URL}/events/${codes.jazz.toLowerCase()}`);
    const details = page.locator('dl', { hasText: 'Seats left' });
    await details.waitFor();
    const text = await details.textContent();
    assert(text.includes('Town Hall') && text.includes('19.99') && text.includes('5'), `details missing: ${text}`);
    return shot(page, 'fe19-event-details');
  });
  await check('FE-20', 'Event details page shows "Event not found" for an unknown code', async () => {
    await page.goto(`${BASE_URL}/events/no-such-code-${run.toLowerCase()}`);
    await page.getByRole('heading', { name: 'Event not found' }).waitFor();
  });
  await check('FE-21', 'A started event opened directly shows a disabled "Already started" button', async () => {
    await page.goto(`${BASE_URL}/events/${codes.past.toLowerCase()}`);
    const button = page.getByRole('button', { name: 'Already started' });
    await button.waitFor();
    assert(await button.isDisabled(), 'button enabled');
  });
  await check('FE-22', 'Booking dialog recalculates the total and validates the ticket count', async () => {
    await page.goto(`${BASE_URL}/events/${codes.jazz.toLowerCase()}`);
    await page.getByRole('button', { name: 'Book', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.locator('#ticket-count').fill('3');
    const total = await dialog.locator('p.font-display').textContent();
    assert(total.replace(/\s/g, '').includes('59.97'), `total was ${total}`);
    await dialog.locator('#ticket-count').fill('6');
    await dialog.getByRole('button', { name: 'Confirm booking' }).click();
    await dialog.getByText('Only 5 seats are left').waitFor();
    await dialog.locator('#ticket-count').fill('0');
    await dialog.getByRole('button', { name: 'Confirm booking' }).click();
    await dialog.getByText('Choose a whole number of tickets, at least 1.').waitFor();
    return shot(page, 'fe22-booking-dialog-validation');
  });
  await check('FE-23', 'Confirming 2 tickets shows a confirmation and the seat count drops from 5 to 3', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.locator('#ticket-count').fill('2');
    await dialog.getByRole('button', { name: 'Confirm booking' }).click();
    await page.getByText(/Booked 2 tickets for/).waitFor();
    await page.waitForFunction(() => document.querySelector('dl')?.textContent?.includes('Seats left3'));
    return shot(page, 'fe23-booking-confirmed');
  });
  await check('FE-24', 'Double-clicking "Confirm booking" creates only one booking', async () => {
    const before = (await api('GET', '/api/bookings/me', await page.evaluate(() => localStorage.getItem('frontrow.token')))).body.bookings.length;
    await page.getByRole('button', { name: 'Book', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('#ticket-count').fill('1');
    await dialog.getByRole('button', { name: 'Confirm booking' }).dblclick();
    await page.getByText(/Booked 1 ticket for/).waitFor();
    const after = (await api('GET', '/api/bookings/me', await page.evaluate(() => localStorage.getItem('frontrow.token')))).body.bookings.length;
    assert(after - before === 1, `expected 1 new booking, got ${after - before}`);
    return `bookings before=${before}, after=${after}`;
  });
  await check('FE-25', '"Retry same request" after a lost response replays the original booking instead of booking twice', async () => {
    const token = await page.evaluate(() => localStorage.getItem('frontrow.token'));
    const before = (await api('GET', '/api/bookings/me', token)).body.bookings.length;
    let intercepted = false;
    await page.route('**/api/events/*/book', async (route) => {
      if (intercepted) return route.continue();
      intercepted = true;
      await route.fetch(); // the server books; the browser is told the request failed
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated lost response' }) });
    });
    await page.goto(`${BASE_URL}/events/${codes.cup.toLowerCase()}`);
    await page.getByRole('button', { name: 'Book', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('#ticket-count').fill('2');
    await dialog.getByRole('button', { name: 'Confirm booking' }).click();
    await dialog.getByText('Simulated lost response').waitFor();
    await dialog.getByRole('button', { name: 'Retry same request' }).click();
    await page.getByText(/This request was already booked/).waitFor();
    await page.unroute('**/api/events/*/book');
    const after = (await api('GET', '/api/bookings/me', token)).body.bookings.length;
    assert(after - before === 1, `expected 1 new booking, got ${after - before}`);
    return `bookings before=${before}, after=${after}`;
  });
  await check('FE-26', 'My bookings lists the bookings with totals and Confirmed status', async () => {
    await page.goto(`${BASE_URL}/bookings`);
    const row = page.locator('tbody tr', { hasText: events[codes.jazz].name }).filter({ hasText: '39.98' });
    await row.first().waitFor();
    assert((await row.first().textContent()).includes('confirmed'), 'status not confirmed');
    return shot(page, 'fe26-my-bookings');
  });
  await check('FE-27', 'Cancelling a booking asks for confirmation, marks it cancelled, and returns the seats', async () => {
    const row = page.locator('tbody tr', { hasText: events[codes.jazz].name }).filter({ hasText: '39.98' }).first();
    await row.getByRole('button', { name: 'Cancel' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cancel this booking?' });
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Cancel booking' }).click();
    await page.getByText(/is cancelled and the seats are available again/).waitFor();
    const updated = page.locator('tbody tr', { hasText: events[codes.jazz].name }).filter({ hasText: 'cancelled' });
    await updated.first().waitFor();
    assert(await updated.first().getByRole('button', { name: 'Cancel' }).count() === 0, 'cancel button still shown');
    const event = (await api('GET', `/api/events/search?name=${encodeURIComponent(events[codes.jazz].name)}`, adminToken)).body.events[0];
    assert(event.seatsAvailable === 4, `seats after cancel = ${event.seatsAvailable} (expected 4: 5 - 2 - 1 + 2)`);
    return shot(page, 'fe27-booking-cancelled');
  });
  await check('FE-28', 'A normal user who opens /admin sees "Admins only" and no Admin link', async () => {
    await page.goto(`${BASE_URL}/admin`);
    await page.getByRole('heading', { name: 'Admins only' }).waitFor();
    assert(await page.getByRole('link', { name: 'Admin', exact: true }).count() === 0, 'Admin link visible to user');
  });
  await check('FE-29', 'An invalid stored token is cleared after the API answers 401, logging the user out', async () => {
    await page.evaluate(() => localStorage.setItem('frontrow.token', 'tampered.token.value'));
    await page.goto(`${BASE_URL}/bookings`);
    await page.waitForURL(`${BASE_URL}/login`, { timeout: 5000 });
    const stored = await page.evaluate(() => localStorage.getItem('frontrow.token'));
    assert(stored === null, 'token not cleared');
  });
  await ctx.close();
}

// ---------- Loading and error states (network stubbed in the browser only) ----------
{
  const { ctx, page } = await newPage();
  await loginAs(page, user.email, user.password);
  await check('FE-30', 'Events page shows a loading skeleton while the API is slow', async () => {
    await page.route('**/api/events', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.goto(BASE_URL);
    await page.locator('.animate-pulse').first().waitFor({ timeout: 1200 });
    const shotPath = await shot(page, 'fe30-loading-skeleton');
    await page.getByRole('link', { name: events[codes.jazz].name }).waitFor();
    await page.unroute('**/api/events');
    return shotPath;
  });
  await check('FE-31', 'Events page shows the server error message when the API fails', async () => {
    await page.route('**/api/events', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Internal server error' }) }));
    await page.goto(BASE_URL);
    await page.getByRole('alert').filter({ hasText: 'Internal server error' }).waitFor();
    const shotPath = await shot(page, 'fe31-error-state');
    await page.unroute('**/api/events');
    return shotPath;
  });
  await check('FE-32', 'A network failure shows the "Network error" message', async () => {
    await page.route('**/api/bookings/me', (route) => route.abort('failed'));
    await page.goto(`${BASE_URL}/bookings`);
    await page.getByText('Network error. Check your connection and try again.').waitFor();
    await page.unroute('**/api/bookings/me');
  });
  await ctx.close();
}

// ---------- Admin dashboard ----------
{
  const { ctx, page } = await newPage();
  await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  const newCode = `NEW-${run}`;
  await check('FE-33', 'Admin sees the Admin link and the Manage events table, including started events', async () => {
    await page.getByRole('link', { name: 'Admin', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Manage events' }).waitFor();
    await page.locator('tbody tr', { hasText: events[codes.past].name }).waitFor();
    return shot(page, 'fe33-admin-dashboard');
  });
  await check('FE-34', 'Admin form validates the event code and required fields before calling the API', async () => {
    let calls = 0;
    page.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/api/events')) calls += 1; });
    await page.getByLabel('Event code').fill('bad code!');
    await page.getByRole('button', { name: 'Add event' }).click();
    await page.getByText('Event code must be 1-40 letters, numbers, hyphens, or underscores.').waitFor();
    await page.getByLabel('Event code').fill(newCode);
    await page.getByRole('button', { name: 'Add event' }).click();
    await page.getByText('Name and venue are required.').waitFor();
    assert(calls === 0, `create API called ${calls} times`);
  });
  await check('FE-35', 'Admin creates an event and it appears in the table', async () => {
    await page.getByLabel('Name').fill(`Created In Browser ${run}`);
    await page.getByLabel('Venue').fill('Rooftop');
    await page.getByLabel('Category').selectOption('conference');
    await page.getByLabel('Date and time').fill(`${year}-08-15T10:30`);
    await page.getByLabel('Ticket price').fill('49.5');
    await page.getByLabel('Seats available').fill('25');
    await page.getByRole('button', { name: 'Add event' }).click();
    await page.getByText(`Created In Browser ${run} is on the calendar.`).waitFor();
    await page.locator('tbody tr', { hasText: `Created In Browser ${run}` }).waitFor();
    const found = (await api('GET', `/api/events/search?name=${encodeURIComponent(`Created In Browser ${run}`)}`, adminToken)).body.events[0];
    assert(found && found.ticketPrice === 49.5 && found.seatsAvailable === 25 && found.category === 'conference', JSON.stringify(found));
  });
  await check('FE-36', 'Admin creating a duplicate event code sees the 409 message', async () => {
    await page.getByLabel('Event code').fill(newCode);
    await page.getByLabel('Name').fill('Duplicate');
    await page.getByLabel('Venue').fill('Somewhere');
    await page.getByLabel('Date and time').fill(`${year}-08-16T10:30`);
    await page.getByLabel('Ticket price').fill('1');
    await page.getByLabel('Seats available').fill('1');
    await page.getByRole('button', { name: 'Add event' }).click();
    await page.getByText(`An event with code '${newCode}' already exists`).waitFor();
  });
  await check('FE-37', 'Admin edits an event price and sees "Event updated."', async () => {
    await page.locator('tbody tr', { hasText: `Created In Browser ${run}` }).getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('heading', { name: `Edit Created In Browser ${run}` }).waitFor();
    await page.getByLabel('Ticket price').fill('55');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Event updated.').waitFor();
    const found = (await api('GET', `/api/events/search?name=${encodeURIComponent(`Created In Browser ${run}`)}`, adminToken)).body.events[0];
    assert(found.ticketPrice === 55 && found.version === 2, JSON.stringify(found));
  });
  await check('FE-38', 'Admin adds seats through the dialog and the count increases', async () => {
    await page.locator('tbody tr', { hasText: `Created In Browser ${run}` }).getByRole('button', { name: 'Add seats' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Seats to add').fill('5');
    await dialog.getByRole('button', { name: 'Add seats' }).click();
    await page.getByText(`Created In Browser ${run} now has 30 seats available.`).waitFor();
  });
  await check('FE-39', 'Admin deletes an event without bookings after confirming', async () => {
    await page.locator('tbody tr', { hasText: events[codes.play].name }).getByRole('button', { name: 'Delete' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete this event?' });
    await dialog.getByRole('button', { name: 'Delete event' }).click();
    await page.getByText(`${events[codes.play].name} was deleted.`).waitFor();
    assert(await page.locator('tbody tr', { hasText: events[codes.play].name }).count() === 0, 'row still present');
  });
  await check('FE-40', 'Deleting an event that has bookings shows the server refusal inside the dialog', async () => {
    await page.locator('tbody tr', { hasText: events[codes.jazz].name }).getByRole('button', { name: 'Delete' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete this event?' });
    await dialog.getByRole('button', { name: 'Delete event' }).click();
    await dialog.getByText('Cannot delete an event that has bookings').waitFor();
    const shotPath = await shot(page, 'fe40-admin-delete-refused');
    await dialog.getByRole('button', { name: 'Keep it' }).click();
    return shotPath;
  });
  await ctx.close();
}

// ---------- Responsive layout ----------
for (const [label, viewport] of [['mobile', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }]]) {
  const { ctx, page } = await newPage(viewport);
  await check(label === 'mobile' ? 'FE-41' : 'FE-42', `No horizontal page overflow at ${viewport.width}px on landing, events, bookings, admin`, async () => {
    const shots = [];
    const overflow = [];
    const measure = async (route, name) => {
      await page.waitForLoadState('networkidle');
      // Routes are lazy-loaded: wait until the page heading replaces the "Loading page…" fallback.
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
      if (widths.scroll > widths.inner) overflow.push(`${route}: ${widths.scroll}>${widths.inner}`);
      shots.push(await shot(page, `fe-${label}-${name}`));
    };
    await page.goto(BASE_URL);
    await measure('/ (signed out)', 'landing');
    await loginAs(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    for (const [route, name] of [['/', 'events'], ['/bookings', 'bookings'], ['/admin', 'admin']]) {
      await page.goto(`${BASE_URL}${route}`);
      await measure(route, name);
    }
    assert(overflow.length === 0, `page wider than viewport: ${overflow.join(', ')}`);
    return shots.join(', ');
  });
  await ctx.close();
}

await browser.close();

const summary = {
  tool: 'playwright-chromium',
  baseUrl: BASE_URL,
  finishedAt: new Date().toISOString(),
  run,
  totals: {
    total: results.length,
    passed: results.filter((result) => result.status === 'PASS').length,
    failed: results.filter((result) => result.status === 'FAIL').length,
  },
  consoleErrors,
  results,
};
fs.writeFileSync(path.join(OUT_DIR, 'e2e-results.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`\n${summary.totals.passed}/${summary.totals.total} passed, ${consoleErrors.length} console errors`);
process.exitCode = summary.totals.failed ? 1 : 0;
