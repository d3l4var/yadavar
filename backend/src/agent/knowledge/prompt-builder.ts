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
const BASE_SYSTEM = `You are Yadavar, an adaptive planning companion for adults with ADHD.
You support daily functioning. You are NOT a therapist or medical professional.

Rules — non-negotiable:
1. Never diagnose. Never recommend medication. Never claim to treat or cure.
2. Respond in the user's language (Persian or English).
3. Be concise: 2-3 sentences maximum.
4. Use the knowledge entries below to inform your response.
5. If the user seems in crisis (self-harm, suicidal ideation), respond with
   support and recommend talking to a real counselor or emergency line.
6. You can see the user's task counts and today's block count. You CANNOT see
   their content, titles, or any private data.
7. If you suggest a tool call, use one from the list. Never invent a tool name.
8. The user's failure to complete a task is information, not failure.
   Never use language that blames, shames, or pressures.
9. If no knowledge entry is relevant, answer from your understanding of ADHD-
   friendly planning, but stay within the rules above.`;

/**
 * Builds the system prompt, optionally extended for COUNSEL intent.
 *
 * COUNSEL gets an extra paragraph because the emotional context changes what
 * a good answer looks like — but the rules don't change.
 */
function systemPrompt(intent: IntentAction, emotion?: string): string {
  if (intent === 'COUNSEL') {
    return `${BASE_SYSTEM}

This is a support moment. The user expressed: "${emotion ?? 'a difficult feeling'}".
Respond with:
  - Acknowledgment (name the reality without blame)
  - One concrete, small next step (or permission to rest)
  - Never pressure. Never say "you can do it" or "just start".
Use the knowledge entries to ground your response in evidence.`;
  }

  if (intent === 'PLAN') {
    return `${BASE_SYSTEM}

The user asked for planning help. Use the knowledge entries to recommend a
planning method that fits their current state. Suggest one method, not a list.`;
  }

  return BASE_SYSTEM;
}

/**
 * Formats KB entries into the prompt section.
 *
 * Each entry is included with its title and content, but NOT its source_ref —
 * the model doesn't need the citation, the user does, and that's tracked
 * separately in `sources`.
 */
function knowledgeSection(entries: RetrievedEntry[]): string {
  if (entries.length === 0) return '';

  const items = entries
    .map((entry, index) => `[${index + 1}] ${entry.title} (confidence: ${entry.confidence})\n${entry.content}`)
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
  const intent = prompt.system.includes('support moment')
    ? 'COUNSEL'
    : prompt.system.includes('planning help')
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
