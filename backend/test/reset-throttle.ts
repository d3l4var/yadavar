import { execFileSync } from 'node:child_process';

/**
 * Every e2e file starts with an empty throttle window.
 *
 * The throttler counts `/auth/*` (10/min per IP) in Redis. `--runInBand` runs the
 * suites back-to-back from one address, so `app.e2e-spec` spends most of the
 * minute's budget and the next suite — registering its own user — fails on a 429
 * that says nothing about the code under test. globalSetup clears the window
 * once; clearing it per file does the same for every suite in the run.
 *
 * Within a file the counters behave normally, so the tests that flood a limiter
 * on purpose (e.g. `/oauth/token` 20/min) still see it trip.
 */
try {
  execFileSync('bash', ['-lc', "redis-cli --scan --pattern 'throttle:*' | xargs -r redis-cli del >/dev/null"]);
} catch {
  /* no redis-cli on this host: suites still run, they just share the window */
}
