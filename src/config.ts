export interface AppConfig {
  port: number;
  jwtSecret: string;
  databasePath: string;
  adminEmail?: string;
  adminPassword?: string;
  adminName: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1) {
    throw new Error('PORT must be a positive whole number');
  }
  return {
    port,
    jwtSecret: env.JWT_SECRET ?? 'dev-only-change-me',
    databasePath: env.DATABASE_PATH ?? 'data/event-booking.sqlite',
    adminEmail: env.ADMIN_EMAIL,
    adminPassword: env.ADMIN_PASSWORD,
    adminName: env.ADMIN_NAME ?? 'Administrator',
  };
}
