#!/usr/bin/env node
/**
 * P3.1 remediation probes — prove the fixes that the happy-path suites miss:
 *
 *   1. Service-Token ingestion works WITHOUT a JWT (the global JwtAuthGuard
 *      used to reject it before ServiceTokenGuard could run) — BUG 5.1.
 *   2. Discovery controllers read the authenticated user id (req.user.id was
 *      undefined → controllers now use user.userId) — BUG 5.2.
 *   3. GET /events/suggested actually ranks: every row carries match_score and
 *      the list is sorted descending — BUG 5.3.
 *   4. The custom-HTTP connector refuses SSRF targets (link-local metadata,
 *      loopback) — BUG 5.4.
 *   5. The calendar feed works with a feed token and no JWT, and rejects a bad
 *      token — BUG 5.1 / BUG 5.5.
 *
 * Usage: BASE=http://127.0.0.1:3000 node scripts/probe-p31.mjs
 * Self-contained: registers its own account, creates its own source + token.
 */

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const API = `${BASE}/api/v1`;

let failures = 0;
function record(name, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function req(method, path, { body, token, expectJson = true } = {}) {
  const h = {};
  if (body !== undefined) h['content-type'] = 'application/json';
  if (token) h.authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  if (expectJson) {
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
  }
  return { status: res.status, json, text, headers: res.headers };
}

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function register(prefix) {
  const email = `${prefix}-${uniq()}@probe.test`;
  const res = await req('POST', '/auth/register', {
    body: { email, password: 'Passw0rd!123' },
  });
  if (res.status !== 201) {
    throw new Error(`register failed: ${res.status} ${res.text.slice(0, 200)}`);
  }
  return { email, token: res.json.data.access_token };
}

async function main() {
  const alice = await register('p31');

  // An authorized discovery source is required before a token can ingest
  // (the privacy gate rejects a source the user never authorised).
  const sourceId = `probe-src-${uniq()}`;
  const createSrc = await req('POST', '/events/suggested/sources', {
    token: alice.token,
    body: {
      source_id: sourceId,
      name: 'Probe Source',
      source_type: 'PASSIVE_INGESTION',
      connector_type: 'custom_http',
      connector_config: { url: 'https://example.com/feed.json' },
    },
  });
  record(
    'discovery source is created (userId resolved, not undefined)',
    createSrc.status === 201 && createSrc.json?.data?.id,
    `${createSrc.status}`,
  );

  // ---------- BUG 5.2: userId is read correctly (token create needs it) ----------
  const tokenRes = await req('POST', '/integrations/tokens', {
    token: alice.token,
    body: {
      source_id: sourceId,
      name: 'Probe Source',
      scopes: ['events.suggested.ingest'],
    },
  });
  const serviceToken = tokenRes.json?.data?.token;
  record(
    'service token is created (userId resolved, not undefined)',
    tokenRes.status === 201 && typeof serviceToken === 'string' && serviceToken.length > 10,
    `${tokenRes.status}`,
  );

  // ---------- BUG 5.1: service-token ingestion works WITHOUT a JWT ----------
  if (serviceToken) {
    const ingest = await req('POST', '/events/suggested/ingest', {
      token: serviceToken, // service token, not JWT
      body: {
        source_event_id: `evt-${uniq()}`,
        title: 'Probe Concert',
        event_type: 'CONCERT',
        start_at: new Date(Date.now() + 86400000).toISOString(),
        location: { lat: 35.7, lon: 51.4, name: 'Tehran' },
        price: 100000,
        discount_percent: 20,
      },
    });
    record(
      'ingest with a service token and NO JWT succeeds',
      ingest.status === 201,
      `${ingest.status} ${ingest.json?.error?.code ?? ''}`,
    );

    const noAuth = await req('POST', '/events/suggested/ingest', {
      body: { source_event_id: 'x', title: 'x', event_type: 'OTHER', start_at: new Date().toISOString() },
    });
    record(
      'ingest with no token is still 401 (guard not bypassed)',
      noAuth.status === 401,
      `${noAuth.status}`,
    );
  }

  // ---------- BUG 5.3: list is ranked and carries match_score ----------
  const list = await req('GET', '/events/suggested?limit=20', { token: alice.token });
  const rows = list.json?.data ?? [];
  const allScored = rows.length > 0 && rows.every((r) => typeof r.match_score === 'number');
  const sortedDesc =
    rows.length > 1 && rows.every((r, i) => i === 0 || rows[i - 1].match_score >= r.match_score);
  record(
    'GET /events/suggested returns rows with match_score',
    list.status === 200 && allScored,
    `${list.status} rows=${rows.length}`,
  );
  record(
    'suggestions are sorted by match_score descending',
    rows.length <= 1 || sortedDesc,
    rows.length <= 1 ? 'single row' : 'checked order',
  );

  // ---------- BUG 5.4: SSRF targets are refused ----------
  const srcRes = await req('POST', '/events/suggested/sources', {
    token: alice.token,
    body: {
      source_id: `ssrf-${uniq()}`,
      name: 'SSRF probe',
      source_type: 'ACTIVE_CONNECTOR',
      connector_type: 'custom_http',
      connector_config: { url: 'https://169.254.169.254/latest/meta-data/' },
    },
  });
  const srcRowId = srcRes.json?.data?.id;
  if (srcRowId) {
    const testRes = await req('POST', `/events/suggested/sources/${srcRowId}/test`, {
      token: alice.token,
    });
    const result = testRes.json?.data;
    record(
      'custom-HTTP connector refuses a link-local metadata target (SSRF)',
      testRes.status >= 200 && testRes.status < 300 && result?.success === false,
      `status=${testRes.status} success=${result?.success} err=${String(result?.error ?? '').slice(0, 60)}`,
    );
  } else {
    record('custom-HTTP connector refuses a link-local metadata target (SSRF)', false, `source create ${srcRes.status}`);
  }

  // ---------- BUG 5.1 / 5.5: feed token works without JWT ----------
  const feedTok = await req('POST', '/calendar/feed-token', { token: alice.token });
  const feedToken = feedTok.json?.data?.token;
  record('feed token is generated', feedTok.status === 201 || feedTok.status === 200, `${feedTok.status}`);

  if (feedToken) {
    const feed = await req('GET', `/calendar/feed.ics?token=${encodeURIComponent(feedToken)}`, {
      expectJson: false,
    });
    record(
      'feed.ics with a feed token and NO JWT returns an iCalendar',
      feed.status === 200 && feed.text.includes('BEGIN:VCALENDAR'),
      `${feed.status} ctype=${feed.headers.get('content-type')}`,
    );

    const bad = await req('GET', '/calendar/feed.ics?token=ydv_feed_deadbeef', { expectJson: false });
    record('feed.ics with a bad token is 401', bad.status === 401, `${bad.status}`);
  }

  // cleanup: revoke the source so repeated runs do not accumulate
  if (srcRowId) {
    await req('DELETE', `/events/suggested/sources/${srcRowId}`, { token: alice.token });
  }

  console.log(`\n${failures === 0 ? 'P31 PROBES OK' : `${failures} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('probe crashed:', err.message);
  process.exit(1);
});
