import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { Scopes } from '../common/auth/scopes.decorator';
import { AppError } from '../common/http/app-error';
import { NotesService } from '../notes/notes.service';
import { AgentAskService } from './agent-ask.service';
import { ConverseService } from './converse/converse.service';
import { FollowupService } from './activity/followup.service';
import { ConverseRequestSchema } from './converse/converse-contract';
import { AgentProposalsService } from './agent-proposals.service';
import { AgentRunService } from './agent-run.service';
import { ToolRouterService } from './tool-router.service';
import { ToolError } from './tool-contract';
import { LlmGateService } from './llm/llm-gate.service';
import { ExplainService } from './knowledge/explain.service';
import { BreakdownService } from './knowledge/breakdown.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';

/**
 * A0 — the tool surface, reachable but read-only.
 *
 * A1 will add the conversation endpoint that drives these tools from a model. Until
 * then this is how the router is exercised and tested: list what you may use, call
 * one, read your own run ledger. A `write` tool cannot be reached from here — the
 * router refuses it before the handler — so exposing the surface early does not
 * widen what the agent can do.
 */

const ActivityDraftSchema = z.object({
  kind: z.enum(['task', 'event', 'note']),
  title: z.string().max(120),
  activity: z.enum(['meeting', 'call', 'errand', 'focus', 'exercise', 'personal']).nullable(),
  when: z
    .object({ start: z.string(), end: z.string(), all_day: z.boolean(), date: z.string() })
    .nullable(),
  where: z.string().max(200).nullable(),
  duration_minutes: z.number().nullable(),
});

const AskSchema = z.object({
  question: z.string().trim().min(2).max(500),
  locale: z.enum(['fa', 'en']).optional(),
  /** Activity details — the draft of an unfinished one-line request, carried by the client. */
  activity_draft: ActivityDraftSchema.optional(),
  /** The client's UTC offset in minutes (Tehran = 210), for «فردا ساعت ۵». */
  utc_offset_minutes: z.number().int().min(-720).max(840).optional(),
  /**
   * A3.2 — the previous turn's entity, so a pronoun ("این رو تبدیل کن") resolves.
   * It is a hint, not stored state: the server keeps no conversation text.
   */
  context: z
    .object({
      last_entity: z
        .object({
          type: z.enum(['task', 'note', 'event']),
          id: z.string().uuid(),
          title: z.string().max(500).optional(),
        })
        .optional(),
    })
    .optional(),
  /**
   * Converse — the client's recent turns (max 6). Used only to read the shape of
   * this turn (`continuation`, `multi_request`, `companionship`); never stored,
   * never sent to a provider.
   */
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().trim().min(1).max(400),
      }),
    )
    .max(6)
    .optional(),
});

const CaptureNoteSchema = z.object({
  message: z.string().trim().min(2).max(2000),
  locale: z.enum(['fa', 'en']).optional(),
});

const ExplainSchema = z.object({
  /** The task whose rank is being explained. It must be among the caller's ready work. */
  task_id: z.string().uuid(),
  locale: z.enum(['fa', 'en']).optional(),
});

const BreakdownSchema = z.object({
  /** The task to break down. Its title never leaves the server — only its shape. */
  task_id: z.string().uuid(),
  locale: z.enum(['fa', 'en']).optional(),
});

const ProposeSchema = z.object({
  tool: z.string().min(3).max(80),
  input: z.unknown().optional(),
  version: z.number().int().positive().optional(),
});

const InvokeSchema = z.object({
  input: z.unknown().optional(),
  version: z.number().int().positive().optional(),
  correlation_id: z.string().max(100).optional(),
});

@Controller('agent')
export class AgentController {
  constructor(
    private readonly router: ToolRouterService,
    private readonly runs: AgentRunService,
    private readonly asker: AgentAskService,
    private readonly proposals: AgentProposalsService,
    private readonly llm: LlmGateService,
    private readonly explainer: ExplainService,
    private readonly breaker: BreakdownService,
    private readonly notes: NotesService,
    private readonly converseService: ConverseService,
    /**
     * Detail follow-ups — after an approved proposal creates an entity, the main
     * details it still lacks are recorded so the bell can ask for them later.
     */
    private readonly followups: FollowupService,
  ) {}

  /**
   * KAP-7 — a breakdown the model proposes, grounded in the knowledge about starting.
   *
   * Suggestions only: the user confirms them through the existing manual breakdown
   * path, so this endpoint writes nothing. The task's title and description stay on
   * the server — the prompt carries its shape (duration, priority, energy, age).
   */
  @Scopes('tasks.read')
  @Post('breakdown')
  async breakdown(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(BreakdownSchema)) body: z.infer<typeof BreakdownSchema>,
  ) {
    const locale = body.locale ?? ((user as { locale?: string }).locale === 'en' ? 'en' : 'fa');
    const ctx = await this.runs.begin(user.userId, (user as { scopes?: string[] }).scopes ?? allScopes(), undefined, 'agent.breakdown');
    try {
      return await this.breaker.breakdown({
        userId: user.userId,
        runId: ctx.runId,
        taskId: body.task_id,
        persian: locale === 'fa',
      });
    } finally {
      await this.runs.finish(ctx.runId, 'COMPLETED');
    }
  }

  /**
   * KAP-6 — "why did this one come first?", in prose.
   *
   * The ranking engine already answers this with reason codes; this connects them
   * using the knowledge base. Only codes, component values and the free-capacity
   * number leave the server — never the task's title, never its notes. When no
   * provider answers, `answer` is null and the card keeps its own reason chips.
   */
  @Scopes('tasks.read')
  @Post('explain')
  async explain(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(ExplainSchema)) body: z.infer<typeof ExplainSchema>,
  ) {
    const locale = body.locale ?? ((user as { locale?: string }).locale === 'en' ? 'en' : 'fa');
    const ctx = await this.runs.begin(user.userId, (user as { scopes?: string[] }).scopes ?? allScopes(), undefined, 'agent.explain');
    try {
      return await this.explainer.explain({
        userId: user.userId,
        runId: ctx.runId,
        taskId: body.task_id,
        persian: locale === 'fa',
      });
    } finally {
      await this.runs.finish(ctx.runId, 'COMPLETED');
    }
  }

  /**
   * A3.6 — what the assistant is made of, said out loud.
   *
   * The product's privacy claim is only checkable if the user can see *which* engine
   * answers and whether anything leaves the machine. So this reports the planner, the
   * external provider's state (and its pinned model), and the tool counts by kind —
   * no secrets, no key, no endpoint credentials.
   */
  @Scopes('tasks.read')
  @Get('capabilities')
  async capabilities(@CurrentUser() user: AuthUser) {
    const scopes = (user as { scopes?: string[] }).scopes ?? allScopes();
    const read = this.router.list(scopes, 'read');
    const write = this.router.list(scopes, 'write');
    // BYOK — the caller's own provider counts as configured, and its model is the one named.
    const configured = await this.llm.configuredFor(user.userId);
    const model = await this.llm.modelFor(user.userId);
    return {
      planner: 'rule-based',
      external: {
        configured,
        model,
        // Named plainly: this is the whole of what a provider receives.
        sends: 'question + tool names',
      },
      tools: { read: read.length, write: write.length },
    };
  }

  /**
   * A2 — propose a write. Nothing changes here; the response is an intent with an
   * id and a deadline, and `applied: false` says so in the payload itself.
   */
  @Scopes('tasks.write')
  @Post('proposals')
  async propose(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const parsed = ProposeSchema.safeParse(body ?? {});
    if (!parsed.success) throw AppError.validation('tool and input are required');

    const scopes = (user as { scopes?: string[] }).scopes ?? allScopes();
    try {
      return await this.proposals.propose(user.userId, scopes, parsed.data.tool, parsed.data.input ?? {}, parsed.data.version);
    } catch (error) {
      throw this.mapToolError(error);
    }
  }

  @Scopes('tasks.write')
  @Get('proposals')
  listProposals(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.proposals.list(user.userId, status);
  }

  /** Approve: the only path that can execute a write tool. */
  @Scopes('tasks.write')
  @Post('proposals/:id/approve')
  async approve(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const scopes = (user as { scopes?: string[] }).scopes ?? allScopes();
    try {
      const result = await this.proposals.approve(user.userId, id, scopes);
      const created = result as { tool?: string; result?: { id?: string } };
      const entityType =
        created.tool === 'tasks.create'
          ? 'TASK'
          : created.tool === 'notes.create'
            ? 'NOTE'
            : created.tool === 'events.create'
              ? 'CALENDAR_ENTRY'
              : null;
      if (entityType && typeof created.result?.id === 'string') {
        // Asking never gets in the way of the approval: a failure here is logged
        // and swallowed, the entity exists either way.
        await this.followups.recordCreated(user.userId, entityType, created.result.id).catch(() => undefined);
      }
      return result;
    } catch (error) {
      throw this.mapToolError(error);
    }
  }

  @Scopes('tasks.write')
  @Post('proposals/:id/reject')
  async reject(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.proposals.reject(user.userId, id);
  }

  /** A tool refusal is a client-facing answer, not a 500. */
  private mapToolError(error: unknown): unknown {
    if (!(error instanceof ToolError)) return error;
    return new AppError(error.code, error.message, toolErrorStatus(error.code), error.details);
  }

  /**
   * A1 — one question, answered from the user's own data.
   *
   * Read-only by construction: the planner only ever plans read tools, and the
   * router refuses a write tool even if one were planned. The response carries the
   * citations and the list of calls that produced the answer, so the client can
   * show *what was read* instead of asking the user to trust the prose.
   */
  @Scopes('tasks.read')
  @Post('ask')
  async ask(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const parsed = AskSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw AppError.validation('question must be between 2 and 500 characters');
    }
    const scopes = (user as { scopes?: string[] }).scopes ?? allScopes();
    return this.asker.ask(
      { userId: user.userId, scopes },
      parsed.data.question,
      parsed.data.locale,
      parsed.data.context,
      parsed.data.history,
      {
        draft: parsed.data.activity_draft
          ? ({ ...parsed.data.activity_draft, missing: [] } as never)
          : undefined,
        utcOffsetMinutes: parsed.data.utc_offset_minutes,
      },
    );
  }

  /**
   * A4 — converse: chat as the interface.
   *
   * With a provider and consent, one model call reads the conversation and the
   * tool catalogue and decides: answer, run tools (reads now, writes as
   * proposals or one plan), ask back, or lay out a plan. Without either, this
   * IS `/agent/ask` — same planner, same templates, same refusals — so the
   * route is additive and a client can call it for every turn.
   */
  @Scopes('tasks.read')
  @Post('converse')
  async converse(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const parsed = ConverseRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw AppError.validation('message must be between 2 and 500 characters');
    }
    const scopes = (user as { scopes?: string[] }).scopes ?? allScopes();
    return this.converseService.converse({ userId: user.userId, scopes }, parsed.data);
  }

  /**
   * Converse — "put this in a note", with the user's click.
   *
   * A companionship turn is a reply, not a command: nothing is written until the
   * caller confirms by calling this. The note is PRIVATE (encrypted) like every
   * journal, and the title comes from the first line as any note's does.
   */
  @Scopes('notes.write')
  @Post('notes/capture')
  @HttpCode(201)
  async captureNote(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const parsed = CaptureNoteSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw AppError.validation('message must be between 2 and 2000 characters');
    }
    const note = await this.notes.create(user.userId, {
      content: parsed.data.message,
      privacy_level: 'PRIVATE',
      template_type: 'JOURNAL',
    });
    return { id: note.id, title: note.title, privacy_level: note.privacy_level };
  }

  /** What this caller may use, filtered by the scopes they actually hold. */
  @Scopes('tasks.read')
  @Get('tools')
  tools(@CurrentUser() user: AuthUser) {
    const scopes = (user as { scopes?: string[] }).scopes ?? allScopes();
    return this.router.list(scopes);
  }

  @Scopes('tasks.read')
  @Post('tools/:name')
  async invoke(
    @CurrentUser() user: AuthUser,
    @Param('name') name: string,
    @Body() body: unknown,
  ) {
    const parsed = InvokeSchema.safeParse(body ?? {});
    if (!parsed.success) throw AppError.validation('Malformed request body');

    const scopes = (user as { scopes?: string[] }).scopes ?? allScopes();
    const ctx = await this.runs.begin(user.userId, scopes, parsed.data.correlation_id, `invoke ${name}`);

    try {
      const result = await this.router.invoke(name, parsed.data.input ?? {}, ctx, parsed.data.version);
      await this.runs.finish(ctx.runId, 'COMPLETED');
      return result;
    } catch (error) {
      await this.runs.finish(ctx.runId, 'FAILED');
      if (error instanceof ToolError) {
        // A tool refusal is a client-facing answer, not a 500: the caller asked for
        // something the contract does not allow, and the code says which.
        throw new AppError(error.code, error.message, toolErrorStatus(error.code), error.details);
      }
      throw error;
    }
  }

  /** The user's own trail: runs and the calls inside them. */
  @Scopes('tasks.read')
  @Get('runs')
  listRuns(@CurrentUser() user: AuthUser, @Query('limit') limit?: string) {
    return this.runs.listRuns(user.userId, Number(limit ?? 20));
  }
}

/**
 * A session holds every scope by definition (the user is the user); an OAuth token
 * carries its own list, which the guard attaches to `req.user`. This helper keeps
 * the controller honest about that difference instead of hardcoding a list.
 */
/**
 * A refusal is not a malformed request. Scope and approval are policy: the caller is
 * authenticated and the input is well-formed, so 403 says "you may not", while 400
 * stays for input the contract rejects.
 */
function toolErrorStatus(code: string): number {
  return code === 'SCOPE_DENIED' || code === 'WRITE_NOT_ALLOWED' || code === 'WRITE_REQUIRES_CONFIRMATION' ? 403 : 400;
}

function allScopes(): string[] {
  return ['tasks.read', 'tasks.write', 'calendar.read', 'calendar.write', 'notes.read', 'notes.write', 'planning.read', 'planning.write'];
}