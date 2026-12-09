import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * Rebuilds the dedicated test database from the canonical DDL before the e2e suite.
 * Uses psql so the same migration file that bootstraps dev/prod is exercised.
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
  execFileSync('psql', [...base, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(__dirname, '..', 'prisma', 'migrations', '0001_init', 'migration.sql')], { env });
  process.env.DATABASE_URL = url;
}
