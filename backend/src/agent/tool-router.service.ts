import { Injectable, Logger } from '@nestjs/common';
import { AgentRunService } from './agent-run.service';
import { ToolRegistry } from './tool-registry';
import { ToolError, type ToolContext, type ToolInvocation, type ToolKind, type WriteAuthorization } from './tool-contract';

/**
 * The Tool Router — the only way in.
 *
 * Order matters and is deliberate:
 *
 *   1. resolve (allow-list) — an unknown tool never reaches a handler,
 *   2. kind — A0/A1 refuse `write` tools outright, before any permission check,
 *      because "the agent must not write yet" is a phase decision, not a policy
 *      decision,
 *   3. scope — the caller may only use tools their token/user holds,
 *   4. input — validated against the contract, so a handler never sees a shape it
 *      did not declare,
 *   5. handler,
 *   6. output — validated too: a tool that returns something else is a bug the
 *      boundary catches, not something a prompt has to cope with.
 *
 * Every outcome is written to the ledger, including refusals.
 */
@Injectable()
export class ToolRouterService {
  private readonly logger = new Logger(ToolRouterService.name);

  constructor(
    private readonly registry: ToolRegistry,
    private readonly runs: AgentRunService,
  ) {}

  /**
   * A2 opens `write`, but only behind an approved proposal. The kind list says what
   * the phase allows; `authorization` says what this particular call is allowed to
   * do. A read tool ignores it.
   */
  private readonly allowedKinds: ToolKind[] = ['read', 'write'];

  async invoke(
    name: string,
    rawInput: unknown,
    ctx: ToolContext,
    version?: number,
    authorization?: WriteAuthorization,
  ): Promise<ToolInvocation> {
    const started = Date.now();
    let tool;
    try {
      tool = this.registry.resolve(name, version);
    } catch (error) {
      // Nothing to record against: without a tool there is no version or kind.
      throw error;
    }

    const deny = async (code: ToolError['code'], message: string, details?: Record<string, unknown>) => {
      await this.runs.recordCall({
        runId: ctx.runId,
        tool,
        status: 'DENIED',
        input: rawInput,
        errorCode: code,
        durationMs: Date.now() - started,
      });
      return new ToolError(code, message, details);
    };

    if (!this.allowedKinds.includes(tool.kind)) {
      throw await deny('WRITE_NOT_ALLOWED', `Tool ${tool.name} is not allowed in this phase`, {
        tool: tool.name,
        kind: tool.kind,
      });
    }

    // A write never runs because a model asked. It runs because a human approved a
    // specific proposal — and the proposal id is the only thing that says so.
    if (tool.kind === 'write' && !authorization?.proposal_id) {
      throw await deny(
        'WRITE_REQUIRES_CONFIRMATION',
        `Tool ${tool.name} writes; propose it first and let the user approve it`,
        { tool: tool.name, propose_at: '/agent/proposals' },
      );
    }

    const missing = tool.scopes.filter((scope) => !ctx.scopes.includes(scope));
    if (missing.length) {
      throw await deny('SCOPE_DENIED', `Missing scope for ${tool.name}: ${missing.join(', ')}`, {
        tool: tool.name,
        missing,
      });
    }

    const parsed = tool.input.safeParse(rawInput ?? {});
    if (!parsed.success) {
      throw await deny('INVALID_INPUT', `Invalid input for ${tool.name}`, {
        tool: tool.name,
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      });
    }

    let data: unknown;
    try {
      data = await tool.handler(parsed.data, ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`tool ${tool.name} failed: ${message}`);
      await this.runs.recordCall({
        runId: ctx.runId,
        tool,
        status: 'FAILED',
        input: parsed.data,
        errorCode: 'TOOL_FAILED',
        durationMs: Date.now() - started,
      });
      throw new ToolError('TOOL_FAILED', `Tool ${tool.name} failed: ${message}`, { tool: tool.name });
    }

    const checked = tool.output.safeParse(data);
    if (!checked.success) {
      await this.runs.recordCall({
        runId: ctx.runId,
        tool,
        status: 'FAILED',
        input: parsed.data,
        errorCode: 'INVALID_OUTPUT',
        durationMs: Date.now() - started,
      });
      throw new ToolError('INVALID_OUTPUT', `Tool ${tool.name} returned a shape its contract does not declare`, {
        tool: tool.name,
        issues: checked.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      });
    }

    const duration = Date.now() - started;
    const callId = await this.runs.recordCall({
      runId: ctx.runId,
      tool,
      status: 'OK',
      input: parsed.data,
      output: checked.data,
      durationMs: duration,
    });

    return {
      tool: tool.name,
      version: tool.version,
      kind: tool.kind,
      data: checked.data,
      duration_ms: duration,
      run_id: ctx.runId,
      call_id: callId,
    };
  }

  /** What the caller may see and use right now. */
  list(scopes: string[], kind?: ToolKind) {
    return this.registry.list({ kind: kind ?? this.allowedKinds[0], scopes });
  }
}