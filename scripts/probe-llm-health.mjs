#!/usr/bin/env node
/**
 * LLM provider health probe (deployed environment).
 *
 * The agent's external provider is optional: without LLM_API_KEY the assistant
 * answers from the local rules and that is a supported state. With a key, the
 * provider used to return 403 in the deployed container and nothing noticed —
 * every request silently fell back to the local planner. This probe answers the
 * question "is the configured provider actually answering, and how fast?".
 *
 *   node scripts/probe-llm-health.mjs            # inside the container
 *   node scripts/probe-llm-health.mjs --json
 *
 * Exit codes: 0 = healthy (or not configured — local rules only), 1 = configured
 * but failing. The key is never printed and an error body is never echoed (a
 * provider error may repeat the key); only the status code is reported.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const JSON_OUT = process.argv.includes('--json');

function envValue(key) {
  if (process.env[key] !== undefined) return process.env[key];
  try {
    const env = readFileSync(join(ROOT, 'backend/.env'), 'utf8');
    const line = env.split('\n').find((l) => l.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim().replace(/^["']|["']$/g, '') : '';
  } catch {
    return '';
  }
}

const apiKey = envValue('LLM_API_KEY');
const baseUrl = (envValue('LLM_BASE_URL') || 'https://api.gapgpt.ir/v1').replace(/\/$/, '');
const model = envValue('LLM_MODEL') || 'deepseek-v4-flash';

const report = { configured: Boolean(apiKey), base_url: baseUrl, model, models: null, completion: null };

async function timed(fn) {
  const started = Date.now();
  const res = await fn();
  return { res, ms: Date.now() - started };
}

if (!apiKey) {
  report.status = 'not_configured';
  report.note = 'LLM_API_KEY is unset — the assistant answers from the local rules (supported state)';
} else {
  try {
    const { res: modelsRes, ms: modelsMs } = await timed(() =>
      fetch(`${baseUrl}/models`, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(8000) }),
    );
    report.models = { status: modelsRes.status, ms: modelsMs };

    // One retry: the provider occasionally takes longer than the 8.5s budget on a
    // cold connection (measured 200 in 1.1s, sometimes >8.5s). A single slow call
    // is not an outage; two in a row is.
    let chatRes = null;
    let chatMs = 0;
    for (let attempt = 0; attempt < 2 && !chatRes; attempt++) {
      try {
        const out = await timed(() =>
          fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              model,
              messages: [{ role: 'user', content: 'Reply with JSON {"tool":"tasks.list","input":{}} only.' }],
              reasoning_effort: 'none',
              max_tokens: 200,
            }),
            signal: AbortSignal.timeout(8500),
          }),
        );
        chatRes = out.res;
        chatMs = out.ms;
      } catch (err) {
        if (attempt === 1) throw err;
      }
    }
    let content = '';
    let parsed = null;
    try {
      const body = await chatRes.json();
      content = body?.choices?.[0]?.message?.content ?? '';
      parsed = JSON.parse(content);
    } catch {
      /* non-JSON or empty content: reported as a parse miss, not a crash */
    }
    report.completion = { status: chatRes.status, ms: chatMs, json: parsed !== null, tool: parsed?.tool ?? null };
    report.status = modelsRes.status === 200 && chatRes.status === 200 && parsed !== null ? 'ok' : 'degraded';
  } catch (err) {
    report.status = 'unreachable';
    report.completion = { error: err?.name ?? 'Error' };
  }
}

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`llm provider: ${report.status}`);
  console.log(`  base_url: ${report.base_url} · model: ${report.model} · configured: ${report.configured}`);
  if (report.models) console.log(`  GET /models → ${report.models.status} in ${report.models.ms}ms`);
  if (report.completion?.status) console.log(`  POST /chat/completions → ${report.completion.status} in ${report.completion.ms}ms (json=${report.completion.json}, tool=${report.completion.tool})`);
  if (report.note) console.log(`  ${report.note}`);
}

process.exit(report.status === 'ok' || report.status === 'not_configured' ? 0 : 1);
