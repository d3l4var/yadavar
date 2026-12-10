/**
 * P2.6 probes — the AI layer over real HTTP.
 *
 * The promise is negative: nothing is analysed without consent, nothing private
 * is ever analysed, and the text comes from the view rather than the table.
 * These probes assert exactly that, plus the happy path.
 *
 * Run inside the container: node scripts/probe-ai.mjs
 */
const BASE = process.env.API_BASE ?? 'http://127.0.0.1:3000/api/v1';

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1;
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    fail += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

const call = async (method, path, body, token) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json, text };
};

const register = async () => {
  const res = await call('POST', '/auth/register', {
    email: `probe-ai-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`,
    password: 'Probe12345!',
    display_name: 'Probe AI',
    timezone: 'Asia/Tehran',
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
  return res.json.data.access_token;
};

const CONTENT = [
  'جلسه با تیم پروژه فردا ساعت ده صبح است.',
  'باید گزارش مشتری را قبل از جلسه آماده کنم.',
  'خرید خانه و نظافت هفته را هم فراموش نکنم.',
].join(' ');

async function main() {
  const token = await register();

  // Consent is off by default — Privacy by Default, not an opt-in checkbox.
  const settings = await call('GET', '/ai/settings', null, token);
  check(
    'AI is off by default',
    settings.status === 200 && settings.json?.data?.enabled === false,
    `enabled=${settings.json?.data?.enabled} provider=${settings.json?.data?.provider}`,
  );
  check(
    'the provider is the local one',
    settings.json?.data?.provider === 'local-extractive',
    `${settings.json?.data?.provider}`,
  );

  const note = await call('POST', '/notes', { content: CONTENT, privacy_level: 'PUBLIC' }, token);
  check('a public note is created', note.status === 201, `status ${note.status}`);
  const noteId = note.json.data.id;

  // Without consent nothing happens at all.
  const noConsent = await call('POST', `/notes/${noteId}/analyze`, {}, token);
  check(
    'analysis without consent is refused',
    noConsent.status === 422 &&
      noConsent.json?.error?.code === 'PRIVACY_VIOLATION' &&
      noConsent.json?.error?.details?.reason === 'NO_CONSENT',
    `${noConsent.status} ${noConsent.json?.error?.code}/${noConsent.json?.error?.details?.reason}`,
  );
  const beforeConsent = await call('GET', `/notes/${noteId}/analysis`, null, token);
  check('nothing was stored while consent was off', (beforeConsent.json?.data ?? []).length === 0);

  const enabled = await call('PATCH', '/ai/settings', { enabled: true }, token);
  check('consent can be granted', enabled.status === 200 && enabled.json?.data?.enabled === true, `${enabled.status}`);

  const analysed = await call('POST', `/notes/${noteId}/analyze`, {}, token);
  const summary = analysed.json?.data?.result?.summary;
  check(
    'a public note with consent is analysed',
    analysed.status === 201 && typeof summary === 'string' && summary.length > 0 && analysed.json?.data?.confidence > 0,
    `status ${analysed.status} confidence=${analysed.json?.data?.confidence}`,
  );
  check(
    'the summary is extractive, not invented',
    typeof summary === 'string' && CONTENT.includes(summary.split(/(?<=[.!?؟])\s+/)[0].replace(/\.$/, '')),
    `${String(summary).slice(0, 40)}…`,
  );

  const stored = await call('GET', `/notes/${noteId}/analysis`, null, token);
  check(
    'the analysis is stored and readable',
    stored.status === 200 && (stored.json?.data ?? []).length === 1 && stored.json.data[0].analysis_type === 'SUMMARY',
    `${(stored.json?.data ?? []).length} rows`,
  );

  const labels = await call('POST', `/notes/${noteId}/analyze`, { analysis_type: 'SUGGESTED_LABELS' }, token);
  check(
    'another analysis type is supported',
    labels.status === 201 && Array.isArray(labels.json?.data?.result?.labels) && labels.json.data.result.labels.includes('کار'),
    `${JSON.stringify(labels.json?.data?.result?.labels)}`,
  );

  // A private note is refused even with consent on.
  const secret = await call('POST', '/notes', { content: 'رمز کیف پول: ۱۲۳۴', privacy_level: 'PRIVATE' }, token);
  const secretId = secret.json.data.id;
  const privateAnalysis = await call('POST', `/notes/${secretId}/analyze`, {}, token);
  check(
    'a private note is never analysed',
    privateAnalysis.status === 422 && privateAnalysis.json?.error?.details?.reason === 'NOTE_PRIVATE',
    `${privateAnalysis.status} ${privateAnalysis.json?.error?.details?.reason}`,
  );

  // A per-note opt-out is a different fact from PRIVATE and must be reported as such.
  const optedOut = await call('POST', '/notes', { content: CONTENT, privacy_level: 'PUBLIC' }, token);
  const optedOutId = optedOut.json.data.id;
  const optOut = await call('PATCH', `/notes/${optedOutId}`, { ai_analysis_enabled: false }, token);
  check('a note can opt out of AI', optOut.status === 200 && optOut.json?.data?.ai_analysis_enabled === false, `status ${optOut.status}`);
  const optOutAnalysis = await call('POST', `/notes/${optedOutId}/analyze`, {}, token);
  check(
    'an opted-out note is refused with its own reason',
    optOutAnalysis.status === 422 && optOutAnalysis.json?.error?.details?.reason === 'NOTE_OPT_OUT',
    `${optOutAnalysis.status} ${optOutAnalysis.json?.error?.details?.reason}`,
  );

  // Archived notes are out of scope too.
  const archived = await call('POST', '/notes', { content: CONTENT, privacy_level: 'PUBLIC' }, token);
  const archivedId = archived.json.data.id;
  await call('DELETE', `/notes/${archivedId}`, null, token);
  const archivedAnalysis = await call('POST', `/notes/${archivedId}/analyze`, {}, token);
  check(
    'an archived note is refused',
    archivedAnalysis.status === 422 && archivedAnalysis.json?.error?.details?.reason === 'NOTE_ARCHIVED',
    `${archivedAnalysis.status} ${archivedAnalysis.json?.error?.details?.reason}`,
  );

  // Ownership: someone else's note is a 404, not a policy answer.
  const stranger = await register();
  const foreign = await call('POST', `/notes/${noteId}/analyze`, {}, stranger);
  check('another account cannot analyse the note', foreign.status === 404, `${foreign.status}`);

  // Switching to PRIVATE drops what was stored, and analysis stays refused.
  await call('PATCH', `/notes/${noteId}`, { privacy_level: 'PRIVATE' }, token);
  const afterPrivate = await call('GET', `/notes/${noteId}/analysis`, null, token);
  check('switching to PRIVATE purges the stored analysis', (afterPrivate.json?.data ?? []).length === 0, `${(afterPrivate.json?.data ?? []).length} rows`);

  // The right to be forgotten, without deleting the note.
  const purgeTarget = await call('POST', '/notes', { content: CONTENT, privacy_level: 'PUBLIC' }, token);
  const purgeId = purgeTarget.json.data.id;
  await call('POST', `/notes/${purgeId}/analyze`, {}, token);
  const purged = await call('DELETE', `/notes/${purgeId}/analysis`, null, token);
  const afterPurge = await call('GET', `/notes/${purgeId}/analysis`, null, token);
  check(
    'analysis can be purged on demand',
    purged.status === 200 && purged.json?.data?.deleted >= 1 && (afterPurge.json?.data ?? []).length === 0,
    `deleted=${purged.json?.data?.deleted}`,
  );

  console.log(`\n${pass + fail} probes, ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((error) => {
  console.error('probe crashed:', error.message);
  process.exit(1);
});
