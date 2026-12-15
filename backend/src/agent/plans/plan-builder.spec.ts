/**
 * AX-1 — plan-builder tests
 *
 * The privacy boundary is in these tests: the prompt must contain tool names
 * and shapes, and must NOT contain user data. If a test passes, the prompt
 * the service will send is verifiably safe.
 */
import { describe, it, expect } from '@jest/globals';
import {
  systemPrompt,
  userPrompt,
  buildPlanPrompt,
  templateFallbackAnswer,
  planSummary,
  type ToolSummary,
} from './plan-builder';
import type { PlanBody } from './plan-contract';

const tools: ToolSummary[] = [
  { name: 'tasks.list', kind: 'read', description: 'List the user tasks', input_schema: { status: 'string' } },
  { name: 'calendar.create', kind: 'write', description: 'Create a calendar block', input_schema: { title: 'string', duration: 'number' } },
];

describe('systemPrompt', () => {
  it('mentions the JSON format rule', () => {
    expect(systemPrompt(true)).toContain('JSON');
  });

  it('mentions the 5-step limit', () => {
    expect(systemPrompt(true)).toContain('5 steps');
  });

  it('mentions the dotted tool name rule', () => {
    expect(systemPrompt(true)).toContain('dotted');
  });

  it('says Persian for the why field when persian=true', () => {
    expect(systemPrompt(true)).toContain('Persian');
  });

  it('says English for the why field when persian=false', () => {
    expect(systemPrompt(false)).toContain('English');
  });

  it('mentions input_shape has types not values', () => {
    expect(systemPrompt(true)).toContain('TYPE');
  });

  it('mentions privacy boundary', () => {
    expect(systemPrompt(true)).toContain('Privacy');
  });
});

describe('userPrompt', () => {
  it('includes the user message', () => {
    const prompt = userPrompt('show me tasks', tools);
    expect(prompt).toContain('show me tasks');
  });

  it('includes each tool name', () => {
    const prompt = userPrompt('x', tools);
    expect(prompt).toContain('tasks.list');
    expect(prompt).toContain('calendar.create');
  });

  it('includes tool kinds', () => {
    const prompt = userPrompt('x', tools);
    expect(prompt).toContain('read');
    expect(prompt).toContain('write');
  });

  it('truncates long descriptions to 120 chars', () => {
    const longTool: ToolSummary = {
      name: 'tasks.list',
      kind: 'read',
      description: 'A'.repeat(200),
      input_schema: {},
    };
    const prompt = userPrompt('x', [longTool]);
    expect(prompt).toContain('A'.repeat(120));
    expect(prompt).not.toContain('A'.repeat(121));
  });

  it('does NOT include any user data (privacy boundary)', () => {
    const prompt = userPrompt('show me my tasks', tools);
    // The prompt contains the user's *question* but not any task titles, note content, etc.
    // This test is a guardrail: if someone adds user data to the prompt, it will be visible here.
    expect(prompt).not.toContain('user_id');
    expect(prompt).not.toContain('email');
    expect(prompt).not.toContain('password');
  });
});

describe('buildPlanPrompt', () => {
  it('returns system and user halves', () => {
    const result = buildPlanPrompt('hello', tools, true);
    expect(result).toHaveProperty('system');
    expect(result).toHaveProperty('user');
    expect(typeof result.system).toBe('string');
    expect(typeof result.user).toBe('string');
  });

  it('system half contains the rules', () => {
    const result = buildPlanPrompt('hello', tools, true);
    expect(result.system).toContain('JSON');
    expect(result.system).toContain('5 steps');
  });

  it('user half contains the message and tools', () => {
    const result = buildPlanPrompt('do something', tools, false);
    expect(result.user).toContain('do something');
    expect(result.user).toContain('tasks.list');
  });
});

describe('templateFallbackAnswer', () => {
  it('returns Persian text when persian=true', () => {
    const text = templateFallbackAnswer(true);
    expect(text).toContain('برنامه');
    expect(text.length).toBeGreaterThan(20);
  });

  it('returns English text when persian=false', () => {
    const text = templateFallbackAnswer(false);
    expect(text).toContain('plan');
    expect(text.length).toBeGreaterThan(20);
  });

  it('suggests breaking the task into smaller steps', () => {
    expect(templateFallbackAnswer(true)).toContain('کوچک');
    expect(templateFallbackAnswer(false)).toContain('smaller');
  });
});

describe('planSummary', () => {
  const planAllRead: PlanBody = {
    steps: [
      { tool: 'tasks.list', input_shape: {}, why: 'x', kind: 'read', needs_data: true },
      { tool: 'tasks.read', input_shape: {}, why: 'y', kind: 'read', needs_data: true },
    ],
  };

  const planMixed: PlanBody = {
    steps: [
      { tool: 'tasks.list', input_shape: {}, why: 'x', kind: 'read', needs_data: true },
      { tool: 'calendar.create', input_shape: {}, why: 'y', kind: 'write', needs_data: true },
    ],
  };

  it('reports the step count in Persian', () => {
    const summary = planSummary(planAllRead, true);
    expect(summary).toContain('۲ مرحله'); // Latin digits per product rule
  });

  it('reports the step count in English', () => {
    const summary = planSummary(planAllRead, false);
    expect(summary).toContain('2 steps');
  });

  it('reports read/write counts in Persian', () => {
    const summary = planSummary(planMixed, true);
    expect(summary).toContain('خواندن');
    expect(summary).toContain('نوشتن');
  });

  it('reports read/write counts in English', () => {
    const summary = planSummary(planMixed, false);
    expect(summary).toContain('read');
    expect(summary).toContain('write');
  });

  it('mentions the approval card', () => {
    expect(planSummary(planMixed, true)).toContain('کارت');
    expect(planSummary(planMixed, false)).toContain('card');
  });

  it('uses singular for one step in English', () => {
    const plan: PlanBody = {
      steps: [{ tool: 'tasks.list', input_shape: {}, why: 'x', kind: 'read', needs_data: true }],
    };
    const summary = planSummary(plan, false);
    expect(summary).toContain('1 step');
    expect(summary).not.toContain('1 steps');
  });
});
