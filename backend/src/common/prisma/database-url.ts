import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Prisma 7 no longer accepts `url` in schema.prisma: the connection string is
 * handed to the driver adapter (PrismaService, seed) and to the CLI through
 * prisma.config.ts. The service gets DATABASE_URL from the environment (systemd
 * EnvironmentFile, jest setupFiles, CI); the fallback reads backend/.env so
 * `npm run db:seed` and local scripts work without exporting it first.
 */
export function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envFile = join(process.cwd(), '.env');
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, 'utf8')
      .split('\n')
      .find((l) => l.startsWith('DATABASE_URL='));
    if (line) return line.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  }
  throw new Error('DATABASE_URL is not set and backend/.env has no DATABASE_URL');
}
