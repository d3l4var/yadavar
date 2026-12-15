/**
 * KAP-3 — Prompt Builder: constructs an augmented prompt for the external LLM.
 *
 * The builder is a pure function: it takes the intent, the question, the
 * retrieved KB entries, and a *summary* of the user's current state (counts
 * only — never titles, never content) and produces a system + user prompt.
 *
 * What goes into the prompt:
 *   - System: role, boundaries (non-medical, non-diagnostic), language, rules
 *   - User: the question, KB entries (title + content), user state summary,
 *     and the tool list (names + descriptions only)
 *
 * What does NOT go into the prompt:
 *   - Note content (even PUBLIC — the model doesn't need it for tool selection)
 *   - Task titles (the model doesn't need them for counsel)
 *   - Any PRIVATE data (enforced by the retriever, not by this builder)
 *   - User IDs, emails, tokens
 *
 * The builder also returns the KB entry IDs that were used, so the caller
 * can audit and cite them.
 */

import type { RetrievedEntry } from './retriever-logic';
import type { IntentAction } from './retriever-logic';

export interface UserStateSummary {
  /** How many tasks were completed today — a fact, not content. */
  tasks_done: number;
  /** How many tasks are still open — a count, not a list. */
  tasks_open: number;
  /** How many calendar blocks exist today — a count. */
  blocks_today: number;
  /** The user's timezone — for time-aware responses. */
  timezone?: string;
}

export interface ToolSummary {
  name: string;
  description: string;
}

export interface AugmentedPrompt {
  system: string;
  user: string;
  /** KB entry IDs that were included — for audit and citation. */
  sources: Array<{ id: string; title: string; source_ref: string | null }>;
}

/**
 * The base system prompt — establishes the role and the non-negotiable rules.
 *
 * Every rule here exists because the product promised it to the user, and a
 * model that breaks a promise the product made is worse than one that never
 * answered.
 */
const BASE_SYSTEM = `You are Yadavar, a planning companion for adults with ADHD — not a therapist.
Rules: never diagnose, never mention medication, never claim to treat or cure.
Reply in the user's language, 2-3 sentences, grounded in the knowledge below.
If the user may be in crisis, offer support and point to a real counsellor.
You see only counts (tasks done/open, blocks today) — never titles or private text.
Never blame or pressure; an unfinished task is information, not failure.
If knowledge is irrelevant, answer from ADHD-friendly planning practice within these rules.`;

/**
 * Builds the system prompt, optionally extended for COUNSEL intent.
 *
 * COUNSEL gets an extra paragraph because the emotional context changes what
 * a good answer looks like — but the rules don't change.
 */
function systemPrompt(intent: IntentAction, emotion?: string): string {
  if (intent === 'COUNSEL') {
    return `${BASE_SYSTEM}
Support moment — the user said: "${emotion ?? 'a difficult feeling'}".
Acknowledge the reality without blame, then offer one small next step or permission to rest.
Never say "you can do it" or "just start".`;
  }

  if (intent === 'PLAN') {
    return `${BASE_SYSTEM}
The user asked for planning help: recommend one method that fits their state, not a list.`;
  }

  return BASE_SYSTEM;
}

/**
 * Formats KB entries into the prompt section.
 *
 * Each entry contributes its title, its one-line summary and the first
 * `CONTENT_BUDGET` characters of its body — not the whole body. Measured against
 * this provider, three full entries pushed a counsel call past the API's 10s cap
 * (8.6s, then a timeout); the summary plus the opening of the body carries the
 * actionable part and keeps the request inside the budget. `source_ref` stays out:
 * the model does not cite, the caller does, from `sources`.
 */
const CONTENT_BUDGET = 400;

function knowledgeSection(entries: RetrievedEntry[]): string {
  if (entries.length === 0) return '';

  const items = entries
    .map((entry, index) => {
      const body =
        entry.content.length > CONTENT_BUDGET ? `${entry.content.slice(0, CONTENT_BUDGET)}…` : entry.content;
      return `[${index + 1}] ${entry.title} (confidence: ${entry.confidence})\n${entry.summary}\n${body}`;
    })
    .join('\n\n');

  return `\n\nRelevant knowledge:\n${items}`;
}

/**
 * Formats the user state into a prompt section — counts only, never content.
 */
function stateSection(state: UserStateSummary): string {
  const parts = [
    `Completed today: ${state.tasks_done}`,
    `Open tasks: ${state.tasks_open}`,
    `Calendar blocks today: ${state.blocks_today}`,
  ];
  if (state.timezone) parts.push(`Timezone: ${state.timezone}`);
  return `\n\nUser's current state:\n${parts.join('\n')}`;
}

/**
 * Formats the tool list into a prompt section — names and descriptions only.
 */
function toolSection(tools: ToolSummary[]): string {
  if (tools.length === 0) return '';
  const items = tools
    .map((tool) => `  - ${tool.name}: ${tool.description.slice(0, 80)}`)
    .join('\n');
  return `\n\nAvailable tools (choose one if action is needed, or null for a conversational answer):\n${items}`;
}

/**
 * The main builder. Pure: no I/O, no clock.
 *
 * Returns the prompt AND the sources (KB entry IDs + titles) so the caller
 * can audit and cite them.
 */
export function buildPrompt(params: {
  intent: IntentAction;
  emotion?: string;
  question: string;
  knowledge: RetrievedEntry[];
  userState: UserStateSummary;
  tools?: ToolSummary[];
}): AugmentedPrompt {
  const { intent, emotion, question, knowledge, userState, tools = [] } = params;

  const system = systemPrompt(intent, emotion);
  const kb = knowledgeSection(knowledge);
  const state = stateSection(userState);
  const toolList = toolSection(tools);

  const user = `User said: "${question}"${kb}${state}${toolList}`;

  const sources = knowledge.map((entry) => ({
    id: entry.id,
    title: entry.title,
    source_ref: entry.source_ref,
  }));

  return { system, user, sources };
}

/**
 * A truncated prompt for logging — does NOT include the question or KB content.
 *
 * The audit log records *what was sent* (intent, KB entry count, tool count,
 * state summary) but not *what was said*. This matches the agent run ledger's
 * design: "digest, not payload".
 */
export function promptDigest(prompt: AugmentedPrompt): {
  intent: string;
  kb_entry_count: number;
  tool_count: number;
  system_length: number;
  user_length: number;
} {
  // The intent is in the system prompt's COUNSEL/PLAN extension; we extract
  // it from the sources' presence rather than parsing the system string.
  const system = prompt.system.toLowerCase();
  const intent = system.includes('support moment')
    ? 'COUNSEL'
    : system.includes('planning help')
      ? 'PLAN'
      : 'GENERAL';

  return {
    intent,
    kb_entry_count: prompt.sources.length,
    tool_count: prompt.user.split('\n').filter((line) => line.startsWith('  - ')).length,
    system_length: prompt.system.length,
    user_length: prompt.user.length,
  };
}

/**
 * KAP-6 — the planning explanation prompt.
 *
 * "Why did this one come first?" is the question the ranking engine already answers
 * with reason codes and component values; this turns that into prose a person can
 * use. What goes out is **numbers and codes only** — never the task's title, never
 * its notes. The model explains a *shape* of priority, not a piece of the user's life.
 */
export interface ExplainInput {
  /** Reason codes the ranking engine emitted (`high_priority`, `due_soon`, …). */
  reasons: string[];
  /** Component keys with their normalised value and state. */
  components: Array<{ key: string; state: string; value: number | null }>;
  /** Free minutes the engine assumed, and where that number came from. */
  capacity: { time_minutes: number | null; source: string | null };
  /** The task's rank among ready work. */
  rank: number;
  knowledge: RetrievedEntry[];
}

const EXPLAIN_SYSTEM = `You are Yadavar, a planning companion for adults with ADHD — not a therapist.
Explain, in the user's language and in 2-3 sentences, why this task is the one to do first.
Ground the explanation in the knowledge entries below when they fit; do not invent numbers.
Never diagnose, never mention medication, never blame the user for what is unfinished.
You do not know the task's title or notes — do not guess them or ask for them.`;

export function buildExplainPrompt(input: ExplainInput, persian: boolean): AugmentedPrompt {
  const components = input.components
    .map((component) => `${component.key}: ${component.state}${component.value === null ? '' : ` (${component.value.toFixed(2)})`}`)
    .join(', ');

  const capacity =
    input.capacity.time_minutes === null
      ? `unknown (${input.capacity.source ?? 'no data'})`
      : `${input.capacity.time_minutes} minutes (${input.capacity.source ?? 'unknown source'})`;

  const user = [
    `Language: ${persian ? 'Persian' : 'English'}`,
    `Rank: ${input.rank}`,
    `Reasons: ${input.reasons.length ? input.reasons.join(', ') : 'none'}`,
    `Components: ${components || 'none'}`,
    `Free capacity today: ${capacity}`,
    knowledgeSection(input.knowledge).trim(),
  ]
    .filter(Boolean)
    .join('\n');

  return {
    system: EXPLAIN_SYSTEM,
    user,
    sources: input.knowledge.map((entry) => ({ id: entry.id, title: entry.title, source_ref: entry.source_ref })),
  };
}

/**
 * KAP-7 — the breakdown prompt.
 *
 * The one thing this prompt cannot have is the task's title. A breakdown that names
 * the task would be better, but titles are the user's words and the product's promise
 * is that they stay on the server. What goes out instead is the task's *shape*: how
 * long it is estimated to take, how it is prioritised, whether it already has steps,
 * and how long it has been sitting there. The model proposes scaffolding — "open the
 * file and write only the heading" — and the user renames the steps to fit.
 */
export interface BreakdownShape {
  estimated_minutes: number | null;
  priority: string | null;
  energy: string | null;
  status: string;
  existing_subtasks: number;
  age_days: number;
  has_description: boolean;
}

const BREAKDOWN_SYSTEM = `You are Yadavar, a planning companion for adults with ADHD — not a therapist.
Break the task into 3 to 5 concrete micro-steps that make starting easier.
Rules: one step per line, no numbering, no bullets, no preamble, at most 60 characters per line.
The first step must be physical and take under two minutes.
Never diagnose, never mention medication, never blame the user.
You do not know the task's title — write steps that work for any task of this shape.`;

export function buildBreakdownPrompt(shape: BreakdownShape, knowledge: RetrievedEntry[], persian: boolean): AugmentedPrompt {
  const user = [
    `Language: ${persian ? 'Persian' : 'English'}`,
    `Estimated length: ${shape.estimated_minutes === null ? 'unknown' : `${shape.estimated_minutes} minutes`}`,
    `Priority: ${shape.priority ?? 'unset'}`,
    `Energy needed: ${shape.energy ?? 'unknown'}`,
    `Status: ${shape.status}`,
    `Steps already written: ${shape.existing_subtasks}`,
    `Age: ${shape.age_days} day(s)`,
    `Has a description: ${shape.has_description ? 'yes' : 'no'}`,
    knowledgeSection(knowledge).trim(),
  ]
    .filter(Boolean)
    .join('\n');

  return {
    system: BREAKDOWN_SYSTEM,
    user,
    sources: knowledge.map((entry) => ({ id: entry.id, title: entry.title, source_ref: entry.source_ref })),
  };
}

/**
 * Turns the model's answer into steps.
 *
 * The prompt asks for one per line, but a model that answers with a numbered list is
 * not wrong — it is just formatted. Stripping bullets and numbering is cheaper than
 * rejecting a good answer, and the cap keeps a chatty model from producing a wall.
 */
export function parseBreakdownLines(text: string, max = 5): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((line) => line.length > 0 && line.length <= 120)
    .slice(0, max);
}
