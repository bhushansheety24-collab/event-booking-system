import { hashPassword } from './auth/password';
import { createApp } from './app';
import { systemClock, toIso } from './clock';
import { loadConfig } from './config';
import { openDatabase } from './db/connection';
import { migrate } from './db/migrate';
import { isUniqueViolation } from './errors';

const config = loadConfig();
if (process.env.NODE_ENV === 'production' && config.jwtSecret === 'dev-only-change-me') {
  throw new Error('JWT_SECRET must be changed when NODE_ENV is production');
}
const db = openDatabase(config.databasePath);
migrate(db);
seedAdmin();

const app = createApp({ db, jwtSecret: config.jwtSecret, clock: systemClock() });
app.listen(config.port, () => {
  console.log(`Event booking API listening on port ${config.port}`);
});

function seedAdmin(): void {
  if (!config.adminEmail || !config.adminPassword) return;
  if (config.adminPassword.length < 8) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters');
  }
  try {
    db.prepare(
      `INSERT INTO users (email, password_hash, name, role, created_at)
       VALUES (?, ?, ?, 'admin', ?)`,
    ).run(
      config.adminEmail.trim().toLowerCase(),
      hashPassword(config.adminPassword),
      config.adminName,
      toIso(new Date()),
    );
    console.log(`Seeded admin ${config.adminEmail}`);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
}
