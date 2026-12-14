/**
 * KAP-4 — Unit tests for the generateResponse() mode.
 *
 * These tests verify the pure functions (buildGenerateBody, parseTextResponse)
 * without mocking fetch or needing a running provider. The integration test
 * — that generateResponse() actually calls fetch and returns text — belongs
 * in the e2e suite with a real or stubbed provider.
 */

import { describe, it, expect } from '@jest/globals';
import { buildGenerateBody, parseTextResponse } from './generate-response';
import type { AugmentedPrompt } from '../knowledge/prompt-builder';

const mockPrompt: AugmentedPrompt = {
  system: 'You are Yadavar. Never diagnose. Be concise.',
  user: 'User said: "خسته‌ام"\n\nRelevant knowledge:\n[1] Fatigue Response\nRest is valid.',
  sources: [{ id: 'entry-1', title: 'Fatigue Response', source_ref: 'UX v1.0' }],
};

describe('buildGenerateBody', () => {
  it('uses the pinned model', () => {
    const body = buildGenerateBody('deepseek-v4-flash', mockPrompt);
    expect(body.model).toBe('deepseek-v4-flash');
  });

  it('includes the system prompt from AugmentedPrompt', () => {
    const body = buildGenerateBody('model', mockPrompt);
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toBe(mockPrompt.system);
  });

  it('includes the user prompt from AugmentedPrompt', () => {
    const body = buildGenerateBody('model', mockPrompt);
    expect(body.messages[1].role).toBe('user');
    expect(body.messages[1].content).toBe(mockPrompt.user);
  });

  it('defaults temperature to 0.3', () => {
    const body = buildGenerateBody('model', mockPrompt);
    expect(body.temperature).toBe(0.3);
  });

  it('defaults max_tokens to 150', () => {
    // Measured: 300 tokens took 7.5s for a 107-character answer, 150 took 4.5-5.9s
    // for a longer one. The budget buys latency, not length.
    const body = buildGenerateBody('model', mockPrompt);
    expect(body.max_tokens).toBe(150);
  });

  it('allows overriding temperature', () => {
    const body = buildGenerateBody('model', mockPrompt, { temperature: 0.5 });
    expect(body.temperature).toBe(0.5);
  });

  it('allows overriding max_tokens', () => {
    const body = buildGenerateBody('model', mockPrompt, { maxTokens: 500 });
    expect(body.max_tokens).toBe(500);
  });

  it('sets reasoning_effort to none', () => {
    const body = buildGenerateBody('model', mockPrompt);
    expect(body.reasoning_effort).toBe('none');
  });

  it('does NOT include response_format', () => {
    const body = buildGenerateBody('model', mockPrompt);
    expect(body).not.toHaveProperty('response_format');
  });

  it('has exactly 2 messages (system + user)', () => {
    const body = buildGenerateBody('model', mockPrompt);
    expect(body.messages).toHaveLength(2);
  });
});

describe('parseTextResponse', () => {
  it('extracts text from a valid response', () => {
    const body = {
      choices: [{ message: { content: 'امروز سه کار تموم کردی. استراحت کن.' } }],
      usage: { total_tokens: 150 },
    };
    const result = parseTextResponse(body, 'deepseek-v4-flash');
    expect(result).not.toBeNull();
    expect(result!.text).toBe('امروز سه کار تموم کردی. استراحت کن.');
    expect(result!.tokensUsed).toBe(150);
    expect(result!.model).toBe('deepseek-v4-flash');
  });

  it('returns null when choices is empty', () => {
    const result = parseTextResponse({ choices: [] }, 'model');
    expect(result).toBeNull();
  });

  it('returns null when content is missing', () => {
    const result = parseTextResponse({ choices: [{ message: {} }] }, 'model');
    expect(result).toBeNull();
  });

  it('returns null when content is empty string', () => {
    const result = parseTextResponse({ choices: [{ message: { content: '' } }] }, 'model');
    expect(result).toBeNull();
  });

  it('returns null when content is whitespace only', () => {
    const result = parseTextResponse({ choices: [{ message: { content: '   \n  ' } }] }, 'model');
    expect(result).toBeNull();
  });

  it('returns null when body is null', () => {
    const result = parseTextResponse(null, 'model');
    expect(result).toBeNull();
  });

  it('handles missing usage gracefully (tokensUsed = null)', () => {
    const body = { choices: [{ message: { content: 'Rest is valid.' } }] };
    const result = parseTextResponse(body, 'model');
    expect(result).not.toBeNull();
    expect(result!.tokensUsed).toBeNull();
  });

  it('trims the content', () => {
    const body = { choices: [{ message: { content: '  rest now  ' } }] };
    const result = parseTextResponse(body, 'model');
    expect(result!.text).toBe('rest now');
  });

  it('includes the model name in the result for audit', () => {
    const body = { choices: [{ message: { content: 'ok' } }] };
    const result = parseTextResponse(body, 'test-model');
    expect(result!.model).toBe('test-model');
  });
});
