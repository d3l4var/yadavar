import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Rebuilds the dedicated test database from the canonical DDL before the e2e suite.
 * Uses psql so the same migration files that bootstrap dev/prod are exercised —
 * every migration, not just the initial one, so a schema change that is not
 * applied here fails loudly instead of producing "column does not exist".
 */
export default function globalSetup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://yadavar:yadavar_dev_pw@127.0.0.1:5432/yadavar_test';
  const parsed = new URL(url);
  const env = {
    ...process.env,
    PGPASSWORD: decodeURIComponent(parsed.password),
  };
  const base = ['-h', parsed.hostname, '-p', parsed.port || '5432', '-U', decodeURIComponent(parsed.username), '-d', parsed.pathname.replace(/^\//, '')];
  execFileSync('psql', [...base, '-v', 'ON_ERROR_STOP=1', '-q', '-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'], { env });

  const migrationsDir = join(__dirname, '..', 'prisma', 'migrations');
  const migrations = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const name of migrations) {
    execFileSync('psql', [...base, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(migrationsDir, name, 'migration.sql')], { env });
  }

  process.env.DATABASE_URL = url;

  // The throttler counts `/auth/*` per IP in Redis and the suite registers several
  // accounts; a run that follows another within the same minute would start with
  // the window half-spent and fail on a 429 that has nothing to do with the code.
  try {
    execFileSync('bash', ['-lc', "redis-cli --scan --pattern 'throttle:*' | xargs -r redis-cli del >/dev/null"], { env });
  } catch {
    /* no redis-cli on this host: the suite still runs, it just may inherit a window */
  }
}
