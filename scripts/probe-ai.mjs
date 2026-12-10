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

  // PRIVATE is absolute: asking for AI on a private note must not enable it.
  const privateNote = await call('POST', '/notes', { content: CONTENT, privacy_level: 'PRIVATE' }, token);
  const privateId = privateNote.json.data.id;
  await call('PATCH', `/notes/${privateId}`, { ai_analysis_enabled: true }, token);
  const reread = await call('GET', `/notes/${privateId}`, null, token);
  check(
    'a private note can never be AI-enabled',
    reread.json?.data?.ai_analysis_enabled === false,
    `ai_analysis_enabled=${reread.json?.data?.ai_analysis_enabled}`,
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

  // The read and purge endpoints must be just as strict: a 404, never a policy
  // answer that would confirm the id exists.
  const foreignList = await call('GET', `/notes/${noteId}/analysis`, null, stranger);
  const foreignPurge = await call('DELETE', `/notes/${noteId}/analysis`, null, stranger);
  check(
    'another account cannot read or purge the analyses',
    foreignList.status === 404 && foreignPurge.status === 404,
    `${foreignList.status}/${foreignPurge.status}`,
  );

  // Validation, not policy: a bad type or a non-boolean consent is a 400.
  const badType = await call('POST', `/notes/${noteId}/analyze`, { analysis_type: 'NOPE' }, token);
  const badConsent = await call('PATCH', '/ai/settings', { enabled: 'yes' }, token);
  check(
    'malformed input is rejected as validation',
    badType.status === 400 && badConsent.status === 400,
    `${badType.status}/${badConsent.status}`,
  );

  // Line two of the defence is the database trigger: even a direct insert must be
  // refused for a private note, whatever the service layer does.
  const trigger = await call('POST', '/notes', { content: 'یادداشت خصوصی برای تریگر', privacy_level: 'PRIVATE' }, token);
  const triggerNoteId = trigger.json.data.id;
  const { execFileSync } = await import('node:child_process');
  let triggerBlocked = false;
  let triggerMessage = '';
  try {
    execFileSync(
      'psql',
      ['-h', '127.0.0.1', '-U', 'yadavar', '-d', 'yadavar', '-c',
        `INSERT INTO note_ai_analysis (note_id, analysis_type, result) VALUES ('${triggerNoteId}', 'SUMMARY', '{}'::jsonb)`],
      { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'yadavar_dev_pw' }, stdio: 'pipe' },
    );
  } catch (error) {
    triggerBlocked = true;
    triggerMessage = String(error.stderr ?? error.message).split('\n')[0];
  }
  check(
    'the database trigger refuses analysis of a private note',
    triggerBlocked && /AI analysis forbidden/i.test(triggerMessage),
    triggerMessage.slice(0, 90),
  );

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

  // ---------- P3.1: the audit trail ----------

  // Every access above — allowed or refused — must be on the record, and the
  // user must be able to read their own trail.
  const trail = await call('GET', '/users/me/ai-audit-log?limit=200', null, token);
  const rows = trail.json?.data ?? [];
  const reads = rows.filter((row) => row.action === 'READ' && row.target_entity === 'notes');
  const denials = rows.filter((row) => row.action === 'DENIED');
  check(
    'the trail records reads and refusals',
    trail.status === 200 && reads.length >= 1 && denials.length >= 3,
    `status ${trail.status} reads=${reads.length} denials=${denials.length}`,
  );
  check(
    'a refusal carries its reason',
    denials.some((row) => (row.metadata?.reason_code ?? '') === 'NOTE_PRIVATE') &&
      denials.every((row) => typeof row.reason === 'string' && row.reason.length > 0),
    `${JSON.stringify(denials.map((row) => row.metadata?.reason_code))}`,
  );
  check(
    'a read carries the privacy level it was allowed under',
    reads.some((row) => ['PUBLIC', 'STANDARD'].includes(row.privacy_level)),
    `${JSON.stringify([...new Set(reads.map((row) => row.privacy_level))])}`,
  );

  const deniedOnly = await call('GET', '/users/me/ai-audit-log?action=DENIED', null, token);
  check(
    'the trail can be filtered by action',
    deniedOnly.status === 200 && (deniedOnly.json?.data ?? []).every((row) => row.action === 'DENIED'),
    `${(deniedOnly.json?.data ?? []).length} rows`,
  );

  const window = await call(
    'GET',
    `/users/me/ai-audit-log?from=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`,
    null,
    token,
  );
  const future = await call('GET', '/users/me/ai-audit-log?from=2030-01-01T00:00:00.000Z', null, token);
  check(
    'the trail honours the date range',
    window.status === 200 && (window.json?.data ?? []).length >= 1 && (future.json?.data ?? []).length === 0,
    `window=${(window.json?.data ?? []).length} future=${(future.json?.data ?? []).length}`,
  );

  const foreignTrail = await call('GET', '/users/me/ai-audit-log', null, stranger);
  check(
    'another account sees only its own trail',
    foreignTrail.status === 200 && (foreignTrail.json?.data ?? []).every((row) => row.action !== 'READ' || row.target_entity !== 'notes'),
    `${(foreignTrail.json?.data ?? []).length} rows`,
  );

  console.log(`\n${pass + fail} probes, ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((error) => {
  console.error('probe crashed:', error.message);
  process.exit(1);
});
