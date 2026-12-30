import { Injectable, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { TasksService } from '../tasks/tasks.service';
import { CalendarService } from '../calendar/calendar.service';
import { NotesService } from '../notes/notes.service';
import { LabelsService } from '../labels/labels.service';
import { ToolRegistry } from './tool-registry';
import type { ToolDefinition } from './tool-contract';

/**
 * The read-only tool set — A1's eight tools start with these four.
 *
 * Each one is a thin adapter over the service the API already uses. That is the
 * whole point of the contract: the agent must not have a second implementation of
 * "list my tasks" that can drift from the one the user sees, and it must not have a
 * second place where privacy is decided.
 *
 * The output schemas are deliberately narrow. A tool returns what a copilot needs
 * to answer a question — an id to link to, a title, a time — not the row.
 */

const TaskOut = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  due_date: z.string().nullable(),
  user_priority: z.string().nullable(),
  estimated_duration_minutes: z.number().nullable(),
});

const EntryOut = z.object({
  id: z.string(),
  title: z.string(),
  entry_type: z.string(),
  start_at: z.string(),
  end_at: z.string(),
  all_day: z.boolean(),
  labels: z.array(z.object({ name: z.string(), color: z.string().nullable() })).optional(),
});

const NoteOut = z.object({
  id: z.string(),
  title: z.string().nullable(),
  excerpt: z.string(),
});

const NoteListOut = z.object({
  id: z.string(),
  title: z.string().nullable(),
  excerpt: z.string(),
  privacy_level: z.string(),
});

const LabelOut = z.object({
  id: z.string(),
  name: z.string(),
  family: z.string(),
  color: z.string().nullable(),
});

const iso = (value: Date | string | null | undefined) =>
  value === null || value === undefined ? null : new Date(value).toISOString();

@Injectable()
export class AgentToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly tasks: TasksService,
    private readonly calendar: CalendarService,
    private readonly notes: NotesService,
    private readonly labels: LabelsService,
  ) {}

  onModuleInit(): void {
    // The factories infer their own schema types; the registry only needs the
    // contract, so the widening happens here, once, instead of inside each tool.
    const asContract = <T>(tool: T) => tool as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>;
    this.registry.register(asContract(this.tasksList()));
    this.registry.register(asContract(this.calendarEntries()));
    this.registry.register(asContract(this.notesSearch()));
    this.registry.register(asContract(this.labelsList()));
    this.registry.register(asContract(this.notesList()));
  }

  private tasksList() {
    const inputSchema = z
      .object({
        status: z.enum(['INBOX', 'READY', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
        due_before: z.string().datetime().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      })
      .strict();
    const outputSchema = z.object({ tasks: z.array(TaskOut), count: z.number() });
    return {
      name: 'tasks.list',
      version: 1,
      kind: 'read',
      description: 'List the user’s open tasks, newest-ranked first. Use it to answer "what should I do next".',
      scopes: ['tasks.read'],
      input: inputSchema,
      output: outputSchema,
      handler: async (input, ctx) => {
        const rows = await this.tasks.list(ctx.userId, {
          ...(input.status ? { status: input.status } : {}),
          ...(input.due_before ? { due_before: input.due_before } : {}),
          ...(input.limit ? { limit: String(input.limit) } : { limit: '20' }),
        });
        const tasks = (rows.data as Array<Record<string, unknown>>).map((row) => ({
          id: String(row.id),
          title: String(row.title),
          status: String(row.status),
          due_date: iso(row.due_date as Date | null),
          user_priority: (row.user_priority as string | null) ?? null,
          estimated_duration_minutes: (row.estimated_duration_minutes as number | null) ?? null,
        }));
        return { tasks, count: tasks.length };
      },
    };
  }

  private calendarEntries() {
    const inputSchema = z
      .object({
        start_date: z.string().datetime(),
        end_date: z.string().datetime(),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict();
    const outputSchema = z.object({ entries: z.array(EntryOut), count: z.number() });
    return {
      name: 'calendar.entries',
      version: 1,
      kind: 'read',
      description: 'List calendar blocks between two instants. Use it to answer "what does my day look like".',
      scopes: ['calendar.read'],
      input: inputSchema,
      output: outputSchema,
      handler: async (input, ctx) => {
        const rows = await this.calendar.listEntries(ctx.userId, {
          start_date: input.start_date,
          end_date: input.end_date,
          limit: String(input.limit ?? 50),
        });
        const entries = (rows as Array<Record<string, unknown>>).map((row) => ({
          id: String(row.id),
          title: String(row.title),
          entry_type: String(row.entry_type),
          start_at: iso(row.start_at as Date)!,
          end_at: iso(row.end_at as Date)!,
          all_day: Boolean(row.all_day),
          labels: ((row.labels as Array<{ name: string; color: string | null }> | undefined) ?? []).map((label) => ({
            name: label.name,
            color: label.color ?? null,
          })),
        }));
        return { entries, count: entries.length };
      },
    };
  }

  private notesSearch() {
    const inputSchema = z.object({ query: z.string().trim().min(2).max(200) }).strict();
    const outputSchema = z.object({ notes: z.array(NoteOut), count: z.number() });
    return {
      name: 'notes.search',
      version: 1,
      kind: 'read',
      description: 'Search the user’s notes. Private notes are never included — the query cannot reach them.',
      scopes: ['notes.read'],
      input: inputSchema,
      output: outputSchema,
      handler: async (input, ctx) => {
        // `NotesService.search` already filters `privacy_level <> 'PRIVATE'` in SQL.
        // The tool must not re-implement that filter: one place decides privacy.
        const rows = await this.notes.search(ctx.userId, input.query);
        const notes = (rows as Array<Record<string, unknown>>).slice(0, 10).map((row) => {
          const content = String(row.content ?? '');
          return {
            id: String(row.id),
            title: (row.title as string | null) ?? null,
            excerpt: content.length > 200 ? `${content.slice(0, 200)}…` : content,
          };
        });
        return { notes, count: notes.length };
      },
    };
  }

  /**
   * A3.2 — the read that makes note references resolvable. `notes.list` already
   * hides archived notes and PRIVATE ones are returned only to their owner (which is
   * the caller), so the tool adds no filter of its own: one place decides visibility.
   */
  private notesList() {
    const inputSchema = z
      .object({
        search: z.string().trim().max(200).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict();
    const outputSchema = z.object({ notes: z.array(NoteListOut), count: z.number() });
    return {
      name: 'notes.list',
      version: 1,
      kind: 'read' as const,
      description: 'List or search the user’s notes (archived notes are excluded).',
      scopes: ['notes.read'],
      input: inputSchema,
      output: outputSchema,
      handler: async (input: { search?: string; limit?: number }, ctx: { userId: string }) => {
        const rows = await this.notes.list(ctx.userId, {
          ...(input.search ? { search: input.search } : {}),
          limit: String(input.limit ?? 50),
        });
        const notes = (rows.data as Array<Record<string, unknown>>).map((row) => {
          const content = String(row.content ?? '');
          return {
            id: String(row.id),
            title: (row.title as string | null) ?? null,
            excerpt: content.length > 160 ? `${content.slice(0, 160)}…` : content,
            privacy_level: String(row.privacy_level),
          };
        });
        return { notes, count: notes.length };
      },
    };
  }

  private labelsList() {
    const inputSchema = z.object({ family: z.string().max(40).optional() }).strict();
    const outputSchema = z.object({ labels: z.array(LabelOut), count: z.number() });
    return {
      name: 'labels.list',
      version: 1,
      kind: 'read',
      description: 'List the user’s labels, so a suggestion can name one that exists.',
      scopes: ['tasks.read'],
      input: inputSchema,
      output: outputSchema,
      handler: async (input, ctx) => {
        const rows = await this.labels.list(ctx.userId, input.family);
        const labels = (rows as Array<Record<string, unknown>>).map((row) => ({
          id: String(row.id),
          name: String(row.name),
          family: String(row.family),
          color: (row.color as string | null) ?? null,
        }));
        return { labels, count: labels.length };
      },
    };
  }
}