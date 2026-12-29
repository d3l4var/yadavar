#!/usr/bin/env node
/**
 * Reference connector — the smallest useful "general assistant → Yadavar" bridge.
 *
 * It mints a scoped service token (optionally), posts one thought to
 * POST /capture/quick, and prints what landed. No dependencies beyond fetch, so
 * it can be pasted into a Shortcut, a bot or a cron job.
 *
 *   YADAVAR_URL=http://127.0.0.1:3000 YADAVAR_TOKEN=ydv_sk_… \
 *     node scripts/sample-assistant-connector.mjs "زنگ زدن به دکتر"
 *
 *   node scripts/sample-assistant-connector.mjs --mint --email you@example.com --password '…' "فکر امروز"
 *
 * Options: --mint, --email, --password, --type task|note, --source, --name, --help
 * Docs: 12_IMPLEMENTATION/ASSISTANT_INTEGRATION.md
 */

const BASE = (process.env.YADAVAR_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const API = `${BASE}/api/v1`;

const USAGE = `Usage:
  YADAVAR_URL=http://127.0.0.1:3000 YADAVAR_TOKEN=ydv_sk_… node scripts/sample-assistant-connector.mjs "متن فکر"
  node scripts/sample-assistant-connector.mjs --mint --email you@example.com --password '…' [--type task|note] "متن فکر"`;

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--mint') flags.mint = true;
    else if (arg === '--help' || arg === '-h') flags.help = true;
    else if (arg === '--type') flags.type = argv[++i];
    else if (arg === '--email') flags.email = argv[++i];
    else if (arg === '--password') flags.password = argv[++i];
    else if (arg === '--source') flags.source = argv[++i];
    else if (arg === '--name') flags.name = argv[++i];
    else positional.push(arg);
  }
  return { flags, positional };
}

async function call(method, path, body, token) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

async function mintToken(flags) {
  const email = flags.email ?? process.env.YADAVAR_EMAIL;
  const password = flags.password ?? process.env.YADAVAR_PASSWORD;
  if (!email || !password) throw new Error('--mint needs --email and --password (or YADAVAR_EMAIL / YADAVAR_PASSWORD)');

  const login = await call('POST', '/auth/login', { email, password });
  if (login.status !== 200 && login.status !== 201) {
    throw new Error(`login failed: HTTP ${login.status} ${login.text.slice(0, 200)}`);
  }
  const jwt = login.json?.data?.access_token;
  const created = await call(
    'POST',
    '/integrations/tokens',
    {
      source_id: flags.source ?? 'sample-assistant',
      name: flags.name ?? 'Sample assistant connector',
      scopes: ['capture.write'],
    },
    jwt,
  );
  if (created.status !== 201) throw new Error(`token creation failed: HTTP ${created.status} ${created.text.slice(0, 200)}`);
  const token = created.json.data.token;
  // Shown once by design — print to stderr so stdout stays the capture result.
  console.error(`minted service token (shown once): ${token}`);
  return token;
}

async function main() {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  if (flags.help || positional.length === 0) {
    console.error(USAGE);
    process.exit(flags.help ? 0 : 1);
  }

  const content = positional.join(' ');
  const token = flags.mint ? await mintToken(flags) : process.env.YADAVAR_TOKEN;
  if (!token) throw new Error('set YADAVAR_TOKEN or pass --mint');

  const res = await call('POST', '/capture/quick', { content, ...(flags.type ? { suggested_type: flags.type } : {}) }, token);
  if (res.status !== 201) throw new Error(`capture failed: HTTP ${res.status} ${res.text.slice(0, 300)}`);

  const data = res.json.data;
  console.log(`${data.entity_type} ${data.entity_id}`);
  console.log(data.entity?.title ?? data.entity?.content?.split('\n')[0] ?? '');
}

main().catch((error) => {
  console.error(`sample-assistant-connector: ${error.message}`);
  process.exit(1);
});
